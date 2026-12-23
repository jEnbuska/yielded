// The runner of one item at a time: a `concurrent` of 1.
import { getAt, getFirst, type NotEmptyArray } from "../utils/array.ts";
import { PipelineJob } from "./PipelineJob.ts";
import { asWriteResult } from "./result.ts";

/**
 * One item at a time: nothing goes on before it is asked, as with
 * `Iterator.from(…)` and its helpers. The reader asks the last operator. One
 * that wants an item has the step above it asked, up to the source, and what
 * that step gives goes back down to the one that asked.
 *
 * It makes one call at a time and waits for it, so no step is ever in a call
 * while another is looked at, and every step after the one that is asked
 * waits for an item.
 */
export async function* createOneAtATimeRunner(
  jobs: NotEmptyArray<NotEmptyArray<PipelineJob>>,
): AsyncGenerator<unknown, void, void> {
  let index = 0; // the step that is asked: the last operator first
  while (jobs.length) {
    const job = getFirst(getAt(jobs, index)); // each step has one copy
    if (job.error) throw job.error.reason; // nothing is ahead of it: every step after it waits for an item

    if (PipelineJob.isDone(job)) {
      const above = jobs.splice(index + 1).map(getFirst); // what is above a done step isn't needed
      if (above.length) {
        await job.closeAbove(above); // it is done again once they are closed, or it has failed
        continue;
      }
      jobs.splice(index); // it leaves too
      index--; // the step after it asked: it finds nothing above it now
      continue;
    }

    if (PipelineJob.isRead(job)) {
      if (index + 1 < jobs.length) index++; // it wants an item: the step above it is asked
      else await job.return(); // nothing is above it anymore: it is told the end
      continue;
    }

    if (PipelineJob.isWrite(job)) {
      const { data } = asWriteResult(job.result).value;
      job.result = undefined; // taken: it goes on only when it is asked again
      if (index === 0) yield data; // the last operator's item is the reader's
      else await getFirst(getAt(jobs, --index)).next(data); // the step after it asked for it
      continue;
    }

    await job.next(); // its item was taken, and now it is asked for the next one
  }
}
