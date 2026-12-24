import { getFirst, getLast, type NonEmptyArray } from "../utils/array.ts";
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
 * A runner of an "unordered" pipeline, where any item that is ready goes on.
 * `createPipelineGenerator` calls it for each of its `concurrent` runners
 * that is free, over the same `jobs`. Each call does the first thing below
 * that it can, and says what it did.
 */
export function runUnordered(
  jobs: NonEmptyArray<NonEmptyArray<PipelineJob>>,
): RunnerOutcome {
  const output = findWrite(jobs[0]); // any item of the last operator goes to the reader
  if (output) return giveToReader(output);

  const move = findMove(jobs, findWrite); // any item that is ready moves on, the one furthest down first
  if (move) return moveItem(move.from, move.to);

  if (isSourceWanted(jobs)) void getFirst(getLast(jobs)).next();
  tellTopTheEnd(jobs);
  return idle;
}

function findWrite(copies: PipelineJob[]): PipelineJob | undefined {
  return copies.find(PipelineJob.isWrite); // any copy of the step whose item is ready: nothing keeps their order
}
