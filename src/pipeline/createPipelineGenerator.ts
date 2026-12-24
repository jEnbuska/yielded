// The pipeline of every order: `concurrent` runners over one matrix of jobs.
//
// `jobs[step][copy]` has a `PipelineJob` for each generator: the last
// operator's copies first, and the source's one job at the end
// (`lanes.ts`). A runner (the order's own:
// `runOnePerStep`, `runUnordered` or
// `runManyPerStep`) is a function that looks from the start for
// something to do, so the job furthest down goes on first, and says what it
// did. The pipeline calls it for each of its `concurrent` runners that is
// free: one that made a call stays with it until it has answered, so the
// number of runners is the limit of items in work at once.
//
// What the runners don't do is here: the waiting, giving the reader its
// items, taking out the jobs that are done, and stopping. All that stops the
// pipeline aborts one controller, `jobController`: a job that fails, an
// error thrown in here, and the caller's signal. However the pipeline ends,
// its `finally` block closes every generator, from the reader's end up to
// the source, and the pipeline answers once they have closed, as natively.
// Only the caller's abort tells them all to return at once and waits for
// none of them.

import {
  getAt,
  getFirst,
  getLast,
  type NonEmptyArray,
} from "../utils/array.ts";
import { ignoreError } from "../utils/error.ts";
import { createJobLanes } from "./lanes.ts";
import type { SplitYieldedOptions } from "./options.ts";
import type { IYieldedOperator } from "../protocol.ts";
import type { AnyIterator } from "../utils/iterable.ts";
import { PipelineJob } from "./PipelineJob.ts";
import { runManyPerStep } from "../runners/runManyPerStep.ts";
import { runOneAtATime } from "../runners/runOneAtATime.ts";
import { runOnePerStep } from "../runners/runOnePerStep.ts";
import { runUnordered } from "../runners/runUnordered.ts";
import { findJob, idle } from "../runners/runnerUtils.ts";

const runners = {
  "one-per-step": runOnePerStep,
  "many-per-step": runManyPerStep,
  unordered: runUnordered,
};

/**
 * The pipeline of every order. No generator runs before the first read,
 * which makes the jobs (`createJobLanes`) and starts them (`startJobs`).
 * `generators` has each operator's, made when `Yielded` was called.
 *
 * Each time round it does one thing: it throws what stopped the pipeline,
 * takes out a job that is done, lets a free runner do the first thing it
 * can, or waits for a call to answer.
 */
export async function* createPipelineGenerator(
  source: AnyIterator,
  generators: IYieldedOperator<any>[][],
  { signal, concurrent, order }: SplitYieldedOptions,
): AsyncGenerator<unknown, undefined, void> {
  const run = concurrent === 1 ? runOneAtATime : runners[order]; // one item at a time whatever the order: nothing runs beside it, so nothing goes on before it is asked

  const jobController = new AbortController();
  const stopped = jobController.signal;
  let wake = (): void => undefined; // ends the wait at the end of the loop
  const staying = new Set<PipelineJob>(); // the jobs whose call a runner stays with: one runner each
  const onAnswer = (job: PipelineJob, thrown?: { error: unknown }) => {
    if (thrown) jobController.abort(thrown); // a job that fails stops the pipeline
    staying.delete(job); // its runner is free
    wake();
  };
  const jobs = createJobLanes(source, generators, onAnswer);
  const everyJob = jobs.flat(); // closing is for them all: the matrix loses the jobs that are done
  const aborted = Promise.withResolvers<never>();
  aborted.promise.catch(ignoreError); // nobody may be waiting for it
  stopped.addEventListener("abort", () => {
    aborted.reject(stopped.reason.error);
    wake();
  });
  const callerAborted = Promise.withResolvers<never>();
  callerAborted.promise.catch(ignoreError); // nobody may be waiting for it
  const onAbort = () => {
    jobController.abort({ error: signal.reason }); // an error goes in an object, so that a falsy one is an error too
    everyJob.forEach(PipelineJob.closeAtOnce); // every generator is told to return, and nothing waits for it
    callerAborted.reject(stopped.reason.error); // nothing waits for a close after the caller's abort: the pipeline answers with what stopped it, which is its first error if it had failed already
  };
  signal.addEventListener("abort", onAbort);

  try {
    await Promise.race([aborted.promise, startJobs(jobs, stopped)]); // the abort first: it wins when both have answered
    for (;;) {
      if (stopped.aborted) throw stopped.reason.error; // always looked for first: once the pipeline is stopped nothing goes on, and nothing more is given

      const done = findJob(jobs, PipelineJob.isDone);
      if (done) {
        await Promise.race([aborted.promise, takeOut(done, jobs)]); // nothing goes on before what is above it is closed
        continue;
      }

      const isRunnerFree = staying.size < concurrent;
      const outcome = isRunnerFree && jobs.length ? run(jobs) : idle; // a free runner does the first thing it can
      switch (outcome.type) {
        case "WAIT":
          staying.add(outcome.job);
          break;
        case "WRITE":
          yield outcome.data;
          if (stopped.aborted) break; // the pipeline stopped while the reader had the item
          void outcome.job.next(); // the reader asked again: the last operator goes on
          staying.add(outcome.job);
          break;
        case "IDLE":
          if (!staying.size && !findJob(jobs, PipelineJob.isCalling)) return; // no runner stays with a call, and no job is in one: the pipeline is done
          await new Promise<void>((resolve) => (wake = resolve)); // until a call has answered, or the pipeline is stopped
      }
    }
  } catch (error) {
    jobController.abort({ error }); // what is thrown in here stops the pipeline too
    throw error;
  } finally {
    const closing = PipelineJob.closeInOrder(everyJob).finally(() =>
      signal.removeEventListener("abort", onAbort),
    ); // as natively, what is open has closed before the pipeline answers, however it ends. A signal that lives on doesn't keep the pipeline after that
    const closed = stopped.aborted ? closing.catch(ignoreError) : closing; // once the pipeline is stopped its first error stays, and a close that fails too is dropped. With no failure that is the caller's error
    if (!signal.aborted) await Promise.race([callerAborted.promise, closed]); // an abort that comes during this wait rejects it. After an earlier abort nothing is waited for, and a reader that leaves then leaves without an error, as natively. Once everything has closed the listener is gone, and an abort changes nothing
  }
}

/**
 * A job that is done ends its step, in every order: what is above it is
 * closed first, and then it leaves the matrix.
 */
async function takeOut(done: PipelineJob, jobs: PipelineJob[][]) {
  const above = jobs.splice(done.step + 1); // its step takes no more items, so what is above it isn't needed
  await PipelineJob.closeInOrder(above.flat());
  const copies = getAt(jobs, done.step);
  copies.splice(copies.indexOf(done), 1);
  if (!copies.length) jobs.pop(); // it was the last copy: its step goes too
}

/**
 * Starts every generator, at the first read, each up to what it says first,
 * and then reads the source's first item. If the pipeline is stopped by
 * then, or an operator has returned at once, as `take(0)` does, nothing is
 * read: the pipeline closes the source's job with the others.
 */
async function startJobs(
  jobs: NonEmptyArray<NonEmptyArray<PipelineJob>>,
  stopped: AbortSignal,
) {
  const starting = jobs.toReversed().flat(); // the source's first, then the first operator's
  await Promise.all(starting.map((job) => job.next())); // one that fails stops the pipeline
  if (stopped.aborted || starting.some(PipelineJob.isDone)) return;
  await getFirst(getLast(jobs)).next();
}
