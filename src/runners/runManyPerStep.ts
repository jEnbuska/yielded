import {
  getAt,
  getFirst,
  getLast,
  type NonEmptyArray,
} from "../utils/array.ts";
import { PipelineJob } from "../pipeline/PipelineJob.ts";
import {
  findMove,
  giveToReader,
  idle,
  isSourceWanted,
  moveItem,
  tellTopTheEnd,
  type RunnerOutcome,
} from "./runnerUtils.ts";

/**
 * A runner of a "many-per-step" pipeline, where a step's items go on in the
 * order they came. `createPipelineGenerator` calls it for each of its
 * `concurrent` runners that is free, over the same `jobs`. Each call does
 * the first thing below that it can, and says what it did.
 *
 * A step's copies are kept in the order they got their items (`moveToEnd`),
 * so the first copy that has an item has the step's oldest one.
 */
export function runManyPerStep(
  jobs: NonEmptyArray<NonEmptyArray<PipelineJob>>,
): RunnerOutcome {
  const output = findOldestItem(jobs[0]); // the last operator's oldest item goes to the reader
  if (output) return giveToReader(output);

  const move = findMove(jobs, findOldestItem); // a step's oldest item moves on, the one furthest down first
  if (move) {
    moveToEnd(getAt(jobs, move.to.step), move.to); // it has the newest item of its step now
    return moveItem(move.from, move.to);
  }

  if (isSourceWanted(jobs) && !jobs.some(isHeldBack))
    void getFirst(getLast(jobs)).next(); // not while an item waits for an older one: its runner stays with it, so the pipeline holds `concurrent` items
  for (const job of tellTopTheEnd(jobs)) moveToEnd(getLast(jobs), job); // what it still gives comes after its step's other items
  return idle;
}

function findOldestItem(copies: PipelineJob[]): PipelineJob | undefined {
  const oldest = copies.find(PipelineJob.isNotRead); // the first copy that has an item
  return oldest && PipelineJob.isWrite(oldest) ? oldest : undefined; // while it is still in its call, no later item of its step goes on
}

function isHeldBack(copies: PipelineJob[]): boolean {
  return !findOldestItem(copies) && copies.some(PipelineJob.isWrite); // the step has an item that is ready, but its oldest one isn't
}

function moveToEnd(copies: PipelineJob[], job: PipelineJob) {
  copies.push(...copies.splice(copies.indexOf(job), 1)); // behind the copies of its step that already have an item
}
