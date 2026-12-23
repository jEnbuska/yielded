import { getAt, getLast, type NotEmptyArray } from "../utils/array.ts";
import { asWriteResult } from "./result.ts";
import { PipelineJob } from "./PipelineJob.ts";
import { findRead, findJob, isNotNil } from "./runnerUtils.ts";

/**
 * One runner of an "unordered" pipeline, where any item that is ready goes
 * on. `createPipelineGenerator` starts `concurrent` of them over the same
 * `jobs`. Each round a runner does the first thing below that it can.
 */
export async function* createUnorderedRunner(
  jobs: NotEmptyArray<NotEmptyArray<PipelineJob>>,
): AsyncGenerator<unknown, void, void> {
  while (jobs.length) {
    const doneJob = findJob(jobs, PipelineJob.isDone); // a copy that is done leaves its step
    if (doneJob) {
      const { index } = doneJob;
      const group = getAt(jobs, index);
      if (group.length === 1 && jobs.length > index + 1) {
        const above = jobs.splice(index + 1); // no other copy is left: what is above isn't needed
        await doneJob.closeAbove(above.flat()); // it is done again once they are closed, or it has failed
        continue;
      }
      group.splice(group.indexOf(doneJob), 1);
      if (group.length === 0) jobs.splice(index);
      continue;
    }

    const output = findWrite(jobs[0]); // any item of the last operator goes to the reader
    if (output) {
      const data = asWriteResult(output.result).value.data;
      output.result = undefined;
      yield data;
      await output.next(); // waited for: a `take` that has enough ends the pipeline before another read
      continue;
    }

    const thrownJob = findJob(jobs, PipelineJob.isThrown); // a failure is thrown once no item is ahead of it
    if (thrownJob && !jobs[0].some(PipelineJob.isIdle)) {
      const isAhead = jobs
        .slice(0, thrownJob.index)
        .flat()
        .some(PipelineJob.isNotRead); // an operator after the failed one has an item
      if (!isAhead) throw thrownJob.error!.reason; // only after the items that are further down, the one on its way to the reader included
    }

    const writes = jobs.map(findWrite); // of each step, an item that is ready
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
      await read.next(data); // waited for: the runner stays with the item it brought
      continue;
    }

    if (!thrownJob) {
      const tail = getLast(reads); // the top step's copy that waits for an item: there is one only when the source is gone
      if (tail) {
        void tail.return(); // nothing is above it anymore: it is told the end
        continue;
      }
      const source = getLast(jobs)[0]; // after a failure no end is told and the source isn't read
      const isUnread = source.isSource && PipelineJob.isIdle(source); // no read is running and its last item was taken
      if (isUnread && reads[source.index - 1]) {
        void source.next(); // read only when the step after it waits for an item
        continue;
      }
    }

    const calls = jobs
      .flat()
      .map((job) => job.promise)
      .filter(isNotNil);
    if (calls.length === 0) return; // no call to wait for: the runner ends
    await Promise.race(calls); // nothing to do before a call has answered
  }
}

function findWrite(group: PipelineJob[]): PipelineJob | undefined {
  return group.find(PipelineJob.isWrite); // any copy of the step whose item is ready: nothing keeps their order
}
