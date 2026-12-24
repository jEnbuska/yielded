import {
  getAt,
  getFirst,
  getLast,
  type NotEmptyArray,
} from "../utils/array.ts";
import { PipelineJob } from "./PipelineJob.ts";
import {
  giveToReader,
  idle,
  isSourceWanted,
  moveItem,
  type RunnerStep,
} from "./runnerUtils.ts";

/**
 * A runner of a "one-per-step" pipeline, where each step has one job, so no
 * item overtakes another. Each call does the first thing below that it can,
 * and says what it did.
 */
export function runOnePerStep(
  matrix: NotEmptyArray<NotEmptyArray<PipelineJob>>,
): RunnerStep {
  const jobs = matrix.map(getFirst); // each step has one copy
  const head = getFirst(jobs); // the last operator
  if (PipelineJob.isWrite(head)) return giveToReader(head);

  const to = jobs.find(hasItemAbove); // the job furthest down that waits for an item the step above it has
  if (to) return moveItem(getAt(jobs, to.index + 1), to);

  const top = getLast(jobs); // the source, or the top operator once the source is gone
  if (isSourceWanted(matrix)) void top.next();
  if (PipelineJob.isRead(top)) void top.return(); // nothing is above it anymore: it is told the end
  return idle;
}

function hasItemAbove(job: PipelineJob, step: number, jobs: PipelineJob[]) {
  const above = jobs[step + 1];
  return !!above && PipelineJob.isRead(job) && PipelineJob.isWrite(above);
}
