import {
  asNotEmptyArray,
  getAt,
  getFirst,
  getLast,
  type NotEmptyArray,
} from "../utils/array.ts";
import { PipelineJob } from "./PipelineJob.ts";
import { isNotNil } from "./runnerUtils.ts";
import { asWriteResult, isWriteResult } from "./result.ts";

export async function* createOnePerStepRunner(
  jobMatrix: NotEmptyArray<NotEmptyArray<PipelineJob>>,
): AsyncGenerator<unknown, void, void> {
  while (jobMatrix.length) {
    const jobs = asNotEmptyArray(jobMatrix.map(getFirst)); // each step has one copy
    const done = jobs.find(PipelineJob.isDone);
    if (done) {
      const above = jobMatrix.splice(done.index + 1).map(getFirst); // what is above a done step isn't needed, by any runner: it is taken from the jobs they share
      if (above.length) {
        await done.closeAbove(above); // it is done again once they are closed, or it has failed
        continue;
      }
      jobMatrix.splice(done.index);
      continue;
    }

    const [head] = jobs; // the last operator
    if (isWriteResult(head.result)) {
      const data = head.result.value.data;
      head.result = undefined;
      yield data;
      await head.next(); // waited for: a `take` that has enough ends the pipeline before another read
      continue;
    }

    const thrown = jobs.find(PipelineJob.isThrown);
    if (thrown) {
      if (!PipelineJob.isIdle(head)) {
        // its item is on the way to the reader
        const isAhead = jobs.slice(0, thrown.index).some(PipelineJob.isNotRead); // an operator after the failed one has an item
        if (!isAhead) throw thrown.error!.reason; // only after the items that are further down
      }
    }

    const limit = thrown?.index ?? jobs.length - 1; // after a failure, only what is after the failed one
    const read = jobs
      .slice(0, limit)
      .find(
        (job, index) =>
          PipelineJob.isRead(job) &&
          PipelineJob.isWrite(getAt(jobs, index + 1)),
      );
    if (read) {
      const given = getAt(jobs, read.index + 1);
      const { data } = asWriteResult(given.result).value;
      given.result = undefined;
      if (!given.isSource) void given.next(); // the source is read only when its item has a place
      await read.next(data);
      continue;
    }

    if (!thrown) {
      const tail = getLast(jobs); // after a failure no end is told and the source isn't read
      if (PipelineJob.isRead(tail)) {
        void tail.return(); // nothing is above it anymore: it is told the end
        continue;
      }
      const source = getLast(jobs);
      if (
        source.isSource &&
        !source.result &&
        !source.promise &&
        PipelineJob.isRead(getAt(jobs, source.index - 1)) // read only when the step after it waits for an item
      ) {
        void source.next();
        continue;
      }
    }
    const calls = jobs.map((job) => job.promise).filter(isNotNil);
    if (calls.length === 0) return; // no call to wait for: the runner ends
    await Promise.race(calls); // nothing to do before a call has answered
  }
}
