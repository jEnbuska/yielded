// The pipeline of every order: `concurrent` runners over one matrix of jobs.
//
// `jobs[step][copy]` has a `PipelineJob` for each generator: the last
// operator's copies first, and the source's one job at the end
// (`createJobLanes`, below). A runner (the order's own:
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
// error thrown in here, and the caller's signal. Its abort tells every
// generator to return, and waits for none of them. A pipeline that ends
// without it waits until every generator has returned.

import {
  getAt,
  getFirst,
  getLast,
  type NonEmptyArray,
} from "../utils/array.ts";
import { ignoreError, tryCatch } from "../utils/error.ts";
import { asCount, type SplitYieldedOptions } from "./options.ts";
import type { IYieldedOperator } from "../protocol.ts";
import type { AnyIterator } from "./source.ts";
import { PipelineJob } from "../runners/PipelineJob.ts";
import { runManyPerStep } from "../runners/runManyPerStep.ts";
import { runOneAtATime } from "../runners/runOneAtATime.ts";
import { runOnePerStep } from "../runners/runOnePerStep.ts";
import { runUnordered } from "../runners/runUnordered.ts";
import { findJob, idle } from "../runners/runnerUtils.ts";
import { assertIsIteratorResult } from "../utils/iterable.ts";

const runners = {
  "one-per-step": runOnePerStep,
  "many-per-step": runManyPerStep,
  unordered: runUnordered,
};

/**
 * The pipeline of every order. Nothing runs before the first read, which
 * makes the jobs (`createJobLanes`) and starts them (`startJobs`).
 *
 * Each time round it does one thing: it throws what stopped the pipeline,
 * takes out a job that is done, lets a free runner do the first thing it
 * can, or waits for a call to answer.
 */
export async function* createPipelineGenerator(
  source: AnyIterator,
  options: SplitYieldedOptions,
): AsyncGenerator<unknown, undefined, void> {
  const { signal, concurrent, order } = options;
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
  const [jobs, thrown] = tryCatch(() =>
    createJobLanes(source, options, onAnswer),
  );
  if (thrown) {
    void closeSource(source).catch(ignoreError); // an operator failed as it was called: no generator has started, so the source is told here, and nothing waits for it
    throw thrown.error;
  }
  const everyJob = jobs.flat(); // closing is for them all: the matrix loses the jobs that are done
  const aborted = Promise.withResolvers<never>();
  aborted.promise.catch(ignoreError); // nobody may be waiting for it
  stopped.addEventListener("abort", () => {
    everyJob.forEach(PipelineJob.closeAtOnce); // every generator is told to return, and nothing waits for it
    aborted.reject(stopped.reason.error);
    wake();
  });
  const onAbort = () => jobController.abort({ error: signal.reason }); // an error goes in an object, so that a falsy one is an error too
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
      const step = isRunnerFree && jobs.length ? run(jobs) : idle; // a free runner does the first thing it can
      switch (step.type) {
        case "WAIT":
          staying.add(step.job);
          break;
        case "WRITE":
          yield step.data;
          if (stopped.aborted) break; // the pipeline stopped while the reader had the item
          void step.job.next(); // the reader asked again: the last operator goes on
          staying.add(step.job);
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
    signal.removeEventListener("abort", onAbort); // or a signal that lives on would keep the pipeline
    if (!stopped.aborted) await PipelineJob.closeInOrder(everyJob); // with no error the pipeline ends once every generator has returned, and a return that fails is the caller's error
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
 * Calls every operator and makes its generators, and the source's job. None
 * of them has started.
 *
 * In "many-per-step" and "unordered" an operator has `concurrent`
 * generators, or fewer when it says so itself (its `maxConcurrent`); in
 * "one-per-step" it has one (`getOperatorJobCopiesCount`).
 */
function createJobLanes(
  source: AnyIterator,
  { operators, order, concurrent }: SplitYieldedOptions,
  onAnswer: (job: PipelineJob, thrown?: { error: unknown }) => void,
): NonEmptyArray<NonEmptyArray<PipelineJob>> {
  const lastStep = operators.length - 1;
  const jobs = operators
    .map((init, i) => {
      const { run, maxConcurrent } = init();
      const length = getOperatorJobCopiesCount(
        { order, concurrent },
        maxConcurrent,
      );
      const createJob = () => new PipelineJob(lastStep - i, run(), onAnswer);
      return Array.from({ length }, createJob);
    })
    .reverse(); // the last operator's first, so that a runner finds the job furthest down
  const read = sourceToOperator(source);
  jobs.push([new PipelineJob(jobs.length, read, onAnswer, true)]);
  return jobs as NonEmptyArray<NonEmptyArray<PipelineJob>>;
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

async function closeSource(source: AnyIterator) {
  await source.return?.();
}

function getOperatorJobCopiesCount(
  { order, concurrent }: Pick<SplitYieldedOptions, "order" | "concurrent">,
  maxConcurrent = concurrent, // an operator that says nothing has as many as the pipeline
) {
  const most = asCount(maxConcurrent, "An operator's maxConcurrent"); // in every order, so that one that works with one item at a time doesn't fail with more
  if (order === "one-per-step") return 1;
  return Math.min(most, concurrent);
}

/**
 * The source as an operator that only writes: each `next()` reads one item.
 * An item that is a `Promise` is awaited, as one an operator gives is.
 */
async function* sourceToOperator(
  iterator: AnyIterator,
): IYieldedOperator<unknown> {
  let isOpen = true; // not while it reads: one that ends or fails by itself isn't closed, as `for…of` doesn't close it
  try {
    yield { type: "READ" }; // it is given nothing: a generator that was never started runs no `finally` block, so it starts with the operators and waits here for the first read
    for (;;) {
      isOpen = false;
      const next = await iterator.next();
      assertIsIteratorResult(next);
      if (next.done) return;
      isOpen = true;
      yield { type: "WRITE", data: await next.value };
    }
  } finally {
    if (isOpen) await iterator.return?.();
  }
}
