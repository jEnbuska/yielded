import {
  getAt,
  getFirst,
  getLast,
  type NotEmptyArray,
} from "../utils/array.ts";
import { asWriteResult } from "./result.ts";
import { PipelineJob } from "./PipelineJob.ts";
import { findRead, findJob, isNotNil } from "./runnerUtils.ts";

const given = new WeakMap<PipelineJob, PromiseWithResolvers<void>>(); // the items on their way to the reader, by the job that wrote them

/**
 * One runner of a "many-per-step" pipeline, where a step's items go on in
 * the order they came. `createPipelineGenerator` starts `concurrent` of them
 * over the same `jobs`. Each round a runner does the first thing below that
 * it can.
 */
export async function* createManyPerStepRunner(
  jobs: NotEmptyArray<NotEmptyArray<PipelineJob>>,
): AsyncGenerator<unknown, void, void> {
  while (jobs.length) {
    const doneJob = findJob(jobs, PipelineJob.isDone); // a copy that is done ends its step
    if (doneJob) {
      const { index } = doneJob;
      const above = jobs.splice(index + 1); // its step takes no more items: what is above isn't needed
      if (above.length) {
        await doneJob.closeAbove(above.flat()); // it is done again once they are closed, or it has failed
        continue;
      }
      const group = getAt(jobs, index);
      group.splice(group.indexOf(doneJob), 1); // it leaves its step
      if (group.length === 0) jobs.splice(index); // it was the last copy: its step goes too
      continue;
    }

    const output = asMaybeWrite(findNotRead(jobs[0])); // the last operator's item goes to the reader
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

    const thrownJob = findJob(jobs, PipelineJob.isThrown); // a failure is thrown once no item is ahead of it
    if (thrownJob) {
      const { index } = thrownJob;
      const group = getAt(jobs, index);
      const earlier = group.slice(0, group.indexOf(thrownJob)); // the failed step's copies that got their items earlier
      const isAhead = [...jobs.slice(0, index).flat(), ...earlier].some(
        PipelineJob.isNotRead, // one of them has an item
      );
      if (!isAhead && !getAt(jobs, 0).some(PipelineJob.isIdle))
        throw thrownJob.error!.reason; // only after the items that are further down, the one on its way to the reader included
    }

    const writes = jobs.map(findNotRead).map(asMaybeWrite); // of each step, that item if it is ready: the one that may go on now
    const reads = jobs.map(findRead); // of each step, a copy that waits for an item
    const limit = thrownJob?.index ?? jobs.length - 1; // after a failure, only what is after the failed one
    const read = reads
      .slice(0, limit)
      .find((job, step) => job && writes[step + 1]); // the one furthest down that the step before it has an item for
    if (read) {
      const write = writes[read.index + 1]!; // that item moves one step on
      const { data } = asWriteResult(write.result).value;
      write.result = undefined;
      if (!write.isSource) void write.next(); // its writer goes on at once, but the source is read only when its item has a place
      moveToEnd(getAt(jobs, read.index), read); // it has the newest item of its step now
      await read.next(data); // waited for: the runner stays with the item it brought
      continue;
    }

    if (!thrownJob) {
      const tail = getLast(reads); // the top step's copy that waits for an item: there is one only when the source is gone
      if (tail) {
        moveToEnd(getAt(jobs, tail.index), tail); // what it still gives comes after its step's other items
        void tail.return(); // nothing is above it anymore: it is told the end
        continue;
      }
      const source = getFirst(getLast(jobs)); // after a failure no end is told and the source isn't read
      const isUnread =
        source.isSource && PipelineJob.isIdle(source) && !given.has(source); // no read is running and its last item was taken
      if (
        isUnread &&
        reads[source.index - 1] && // the step after it waits for an item
        !jobs.some(isHeldBack(writes)) // a runner stays with an item that waits for an older one, so the pipeline holds `concurrent` items
      ) {
        void source.next(); // the next item is read, and the runner looks for other work meanwhile
        continue;
      }
    }

    const calls = jobs
      .flat()
      .map((job) => job.promise ?? given.get(job)?.promise)
      .filter(isNotNil); // every call that hasn't answered, and the item on its way to the reader
    if (calls.length === 0) return; // no call to wait for: the runner ends
    await Promise.race(calls); // nothing to do before a call has answered
  }
}

function findNotRead(group: PipelineJob[]): PipelineJob | undefined {
  return group.find(PipelineJob.isNotRead); // the copies are in the order they got their items (`moveToEnd`), so the first that has one got its item first
}

function asMaybeWrite(job: PipelineJob | undefined): PipelineJob | undefined {
  return job && PipelineJob.isWrite(job) ? job : undefined; // while it is still in its call, no later item of its step goes on
}

function isHeldBack(writes: Array<PipelineJob | undefined>) {
  return (group: PipelineJob[], index: number) =>
    !writes[index] && group.some(PipelineJob.isWrite); // the step has an item that is ready, but the one it got first isn't
}

function moveToEnd(group: PipelineJob[], job: PipelineJob) {
  group.push(...group.splice(group.indexOf(job), 1)); // behind the copies of its step that already have an item
}
