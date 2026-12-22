import {
  getAt,
  getFirst,
  getLast,
  type NotEmptyArray,
} from "../utils/array.ts";
import { asWriteResult } from "./result.ts";
import { PipelineWork } from "./PipelineWork.ts";
import { findRead, findWork, isNotNil } from "./runnerUtils.ts";

const given = new WeakMap<PipelineWork, PromiseWithResolvers<void>>(); // the items on their way to the reader, by the work that wrote them

/**
 * One runner of a "many-per-step" pipeline, where a step's items go on in
 * the order they came. `createPipelineGenerator` starts `concurrent` of them
 * over the same `works`. Each round a runner does the first thing below that
 * it can.
 */
export async function* createManyPerStepRunner(
  works: NotEmptyArray<NotEmptyArray<PipelineWork>>,
): AsyncGenerator<unknown, void, void> {
  while (works.length) {
    const doneWork = findWork(works, PipelineWork.isDone); // a copy that is done ends its step
    if (doneWork) {
      const { index } = doneWork;
      const above = works.splice(index + 1); // its step takes no more items: what is above isn't needed
      if (above.length) {
        await doneWork.closeAbove(above.flat()); // it is done again once they are closed, or it has failed
        continue;
      }
      const group = getAt(works, index);
      group.splice(group.indexOf(doneWork), 1); // it leaves its step
      if (group.length === 0) works.splice(index); // it was the last copy: its step goes too
      continue;
    }

    const output = asMaybeWrite(findNotRead(works[0])); // the last operator's item goes to the reader
    if (output) {
      const data = asWriteResult(output.result).value.data;
      output.result = undefined;
      const giving = Promise.withResolvers<void>();
      given.set(output, giving); // on its way it counts as a call, so the other runners wait and don't end
      yield data;
      given.delete(output);
      giving.resolve(); // the runners that waited for it look again
      await output.next(); // waited for: a `take` that has enough ends the pipeline before another read
      continue;
    }

    const thrownWork = findWork(works, PipelineWork.isThrown); // a failure is thrown once no item is ahead of it
    if (thrownWork) {
      const { index } = thrownWork;
      const group = getAt(works, index);
      const earlier = group.slice(0, group.indexOf(thrownWork)); // the failed step's copies that got their items earlier
      const isAhead = [...works.slice(0, index).flat(), ...earlier].some(
        PipelineWork.isNotRead, // one of them has an item
      );
      if (!isAhead && !getAt(works, 0).some(PipelineWork.isIdle))
        throw thrownWork.error!.reason; // only after the items that are further down, the one on its way to the reader included
    }

    const writes = works.map(findNotRead).map(asMaybeWrite); // of each step, that item if it is ready: the one that may go on now
    const reads = works.map(findRead); // of each step, a copy that waits for an item
    const limit = thrownWork?.index ?? works.length - 1; // after a failure, only what is after the failed one
    const read = reads
      .slice(0, limit)
      .find((work, step) => work && writes[step + 1]); // the one furthest down that the step before it has an item for
    if (read) {
      const write = writes[read.index + 1]!; // that item moves one step on
      const { data } = asWriteResult(write.result).value;
      write.result = undefined;
      if (!write.isSource) void write.next(); // its writer goes on at once, but the source is read only when its item has a place
      moveToEnd(getAt(works, read.index), read); // it has the newest item of its step now
      await read.next(data); // waited for: the runner stays with the item it brought
      continue;
    }

    if (!thrownWork) {
      const tail = getLast(reads); // the top step's copy that waits for an item: there is one only when the source is gone
      if (tail) {
        moveToEnd(getAt(works, tail.index), tail); // what it still gives comes after its step's other items
        void tail.return(); // nothing is above it anymore: it is told the end
        continue;
      }
      const source = getFirst(getLast(works)); // after a failure no end is told and the source isn't read
      const isUnread =
        source.isSource && PipelineWork.isIdle(source) && !given.has(source); // no read is running and its last item was taken
      if (
        isUnread &&
        reads[source.index - 1] && // the step after it waits for an item
        !works.some(isHeldBack(writes)) // a runner stays with an item that waits for an older one, so the pipeline holds `concurrent` items
      ) {
        void source.next(); // the next item is read, and the runner looks for other work meanwhile
        continue;
      }
    }

    const calls = works
      .flat()
      .map((work) => work.promise ?? given.get(work)?.promise)
      .filter(isNotNil); // every call that hasn't answered, and the item on its way to the reader
    if (calls.length === 0) return; // no call to wait for: the runner ends
    await Promise.race(calls); // nothing to do before a call has answered
  }
}

function findNotRead(group: PipelineWork[]): PipelineWork | undefined {
  return group.find(PipelineWork.isNotRead); // the copies are in the order they got their items (`moveToEnd`), so the first that has one got its item first
}

function asMaybeWrite(
  work: PipelineWork | undefined,
): PipelineWork | undefined {
  return work && PipelineWork.isWrite(work) ? work : undefined; // while it is still in its call, no later item of its step goes on
}

function isHeldBack(writes: Array<PipelineWork | undefined>) {
  return (group: PipelineWork[], index: number) =>
    !writes[index] && group.some(PipelineWork.isWrite); // the step has an item that is ready, but the one it got first isn't
}

function moveToEnd(group: PipelineWork[], work: PipelineWork) {
  group.push(...group.splice(group.indexOf(work), 1)); // behind the copies of its step that already have an item
}
