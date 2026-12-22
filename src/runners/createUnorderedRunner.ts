import { getAt, getLast, type NotEmptyArray } from "../utils/array.ts";
import { asWriteResult } from "./result.ts";
import { PipelineWork } from "./PipelineWork.ts";
import { findRead, findWork, isNotNil } from "./runnerUtils.ts";

/**
 * One runner of an "unordered" pipeline, where any item that is ready goes
 * on. `createPipelineGenerator` starts `concurrent` of them over the same
 * `works`. Each round a runner does the first thing below that it can.
 */
export async function* createUnorderedRunner(
  works: NotEmptyArray<NotEmptyArray<PipelineWork>>,
): AsyncGenerator<unknown, void, void> {
  while (works.length) {
    const doneWork = findWork(works, PipelineWork.isDone); // a copy that is done leaves its step
    if (doneWork) {
      const { index } = doneWork;
      const group = getAt(works, index);
      if (group.length === 1 && works.length > index + 1) {
        const above = works.splice(index + 1); // no other copy is left: what is above isn't needed
        await doneWork.closeAbove(above.flat()); // it is done again once they are closed, or it has failed
        continue;
      }
      group.splice(group.indexOf(doneWork), 1);
      if (group.length === 0) works.splice(index);
      continue;
    }

    const output = findWrite(works[0]); // any item of the last operator goes to the reader
    if (output) {
      const data = asWriteResult(output.result).value.data;
      output.result = undefined;
      yield data;
      await output.next(); // waited for: a `take` that has enough ends the pipeline before another read
      continue;
    }

    const thrownWork = findWork(works, PipelineWork.isThrown); // a failure is thrown once no item is ahead of it
    if (thrownWork && !works[0].some(PipelineWork.isIdle)) {
      const isAhead = works
        .slice(0, thrownWork.index)
        .flat()
        .some(PipelineWork.isNotRead); // an operator after the failed one has an item
      if (!isAhead) throw thrownWork.error!.reason; // only after the items that are further down, the one on its way to the reader included
    }

    const writes = works.map(findWrite); // of each step, an item that is ready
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
      await read.next(data); // waited for: the runner stays with the item it brought
      continue;
    }

    if (!thrownWork) {
      const tail = getLast(reads); // the top step's copy that waits for an item: there is one only when the source is gone
      if (tail) {
        void tail.return(); // nothing is above it anymore: it is told the end
        continue;
      }
      const source = getLast(works)[0]; // after a failure no end is told and the source isn't read
      const isUnread = source.isSource && PipelineWork.isIdle(source); // no read is running and its last item was taken
      if (isUnread && reads[source.index - 1]) {
        void source.next(); // read only when the step after it waits for an item
        continue;
      }
    }

    const calls = works
      .flat()
      .map((work) => work.promise)
      .filter(isNotNil);
    if (calls.length === 0) return; // no call to wait for: the runner ends
    await Promise.race(calls); // nothing to do before a call has answered
  }
}

function findWrite(group: PipelineWork[]): PipelineWork | undefined {
  return group.find(PipelineWork.isWrite); // any copy of the step whose item is ready: nothing keeps their order
}
