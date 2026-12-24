// The runner of one item at a time: a `concurrent` of 1.
import { getAt, getFirst, type NonEmptyArray } from "../utils/array.ts";
import { PipelineJob } from "../pipeline/PipelineJob.ts";
import { giveToReader, takeItem, type RunnerOutcome } from "./runnerUtils.ts";

/**
 * One item at a time: nothing goes on before it is asked, as with
 * `Iterator.from(…)` and its helpers. The reader asks the last operator. One
 * that wants an item has the step above it asked, up to the source, and what
 * that step gives goes back down to the one that asked.
 *
 * Each call makes one call to a job, and the pipeline waits for it before it
 * calls again, so no step is ever in a call while another is looked at.
 */
export function runOneAtATime(
  jobs: NonEmptyArray<NonEmptyArray<PipelineJob>>,
): RunnerOutcome {
  const step = jobs.findIndex(isAsked); // the step that is asked: every step after it waits for an item
  if (step === -1) return tellEnd(jobAt(jobs, jobs.length - 1)); // nothing is above the top step anymore

  const asked = jobAt(jobs, step);
  if (!PipelineJob.isWrite(asked)) return ask(asked); // its item was taken, and now it is asked for the next one
  if (step === 0) return giveToReader(asked); // the last operator's item is the reader's
  return ask(jobAt(jobs, step - 1), takeItem(asked)); // the step after it asked for it
}

function isAsked(copies: PipelineJob[]): boolean {
  return PipelineJob.isNotRead(getFirst(copies));
}

function jobAt(jobs: PipelineJob[][], step: number): PipelineJob {
  return getFirst(getAt(jobs, step)); // each step has one copy
}

function ask(job: PipelineJob, data?: unknown): RunnerOutcome {
  void job.next(data);
  return { type: "WAIT", job }; // the pipeline waits for it before it calls the runner again
}

function tellEnd(job: PipelineJob): RunnerOutcome {
  void job.return();
  return { type: "WAIT", job };
}
