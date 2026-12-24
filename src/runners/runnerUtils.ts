// What the runners of more than one order share.
import { PipelineJob } from "../pipeline/PipelineJob.ts";
import { asWriteResult } from "../pipeline/result.ts";

/** What a runner did when it was called. The pipeline does the waiting and the giving. */
export type RunnerOutcome =
  | { type: "WAIT"; job: PipelineJob } // it made a call to this job, and stays with it until it has answered
  | { type: "WRITE"; data: unknown; job: PipelineJob } // the last operator's item, for the reader: its job goes on once the reader asks again
  | { type: "IDLE" }; // nothing to do before a call has answered

export const idle: RunnerOutcome = { type: "IDLE" };

export function findJob(
  jobs: PipelineJob[][],
  predicate: (job: PipelineJob) => boolean,
) {
  for (let step = 0; step < jobs.length; step++) {
    const copies = jobs[step]!;
    for (let copy = 0; copy < copies.length; copy++) {
      const job = copies[copy]!;
      if (predicate(job)) return job; // the first one: the furthest down
    }
  } // plain loops: this runs every time round
}

function findRead(copies: PipelineJob[]): PipelineJob | undefined {
  return copies.find(PipelineJob.isRead); // a copy of the step that waits for an item
}

/**
 * The move furthest down: a copy that waits for an item, and the item that
 * the step above it has for it. `findItem` is the order's own: which of a
 * step's items may go on now.
 */
export function findMove(
  jobs: PipelineJob[][],
  findItem: (copies: PipelineJob[]) => PipelineJob | undefined,
) {
  for (let step = 0; step < jobs.length - 1; step++) {
    const to = findRead(jobs[step]!);
    if (!to) continue;
    const from = findItem(jobs[step + 1]!);
    if (from) return { from, to };
  }
}

/** Takes the item a job holds. The job goes on only when it is called again. */
export function takeItem(job: PipelineJob): unknown {
  const { data } = asWriteResult(job.result).value;
  job.result = undefined;
  return data;
}

/** The last operator's item is the reader's. */
export function giveToReader(job: PipelineJob): RunnerOutcome {
  return { type: "WRITE", data: takeItem(job), job };
}

/** An item moves one step on, and the runner stays with it. */
export function moveItem(from: PipelineJob, to: PipelineJob): RunnerOutcome {
  const data = takeItem(from);
  if (!from.isSource) void from.next(); // its writer goes on at once, but the source is read only when its item has a place
  void to.next(data);
  return { type: "WAIT", job: to };
}

/**
 * Once the source is gone, nothing is above the top step anymore: each of its
 * copies that waits for an item is told the end. It gives those copies.
 */
export function tellTopTheEnd(jobs: PipelineJob[][]): PipelineJob[] {
  const waiting = jobs.at(-1)?.filter(PipelineJob.isRead) ?? [];
  for (const job of waiting) void job.return();
  return waiting;
}

/** The source is read only when the step after it waits for an item. */
export function isSourceWanted(jobs: PipelineJob[][]): boolean {
  const source = jobs.at(-1)?.[0];
  if (!source?.isSource || !PipelineJob.isIdle(source)) return false; // the source is gone, a read is running, or its item hasn't been taken
  return !!jobs.at(-2)?.some(PipelineJob.isRead);
}
