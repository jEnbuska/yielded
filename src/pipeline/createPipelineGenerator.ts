// The pipeline of every order: `concurrent` runners over one matrix of jobs.
//
// `jobs[step][copy]` has a `PipelineJob` for each generator: the last
// operator's copies first, and the source's one job at the end
// (`createJobLanes`, below). A runner (the order's own:
// `createOnePerStepRunner`, `createUnorderedRunner` or
// `createManyPerStepRunner`) looks from the start for something to do, so
// the job furthest down goes on first. While it waits for a call it made,
// it does nothing else, so the number of runners is the limit of items in
// work at once. A step whose copies are all done is taken out with all that
// is above it, and the pipeline is done when every runner has returned.

import { getAt, type NotEmptyArray, removeAt } from "../utils/array.ts";
import { ignoreError } from "../utils/error.ts";
import type { SplitYieldedOptions } from "./options.ts";
import type { IYieldedOperator } from "../protocol.ts";
import type { AnyIterator } from "./source.ts";
import { PipelineJob } from "../runners/PipelineJob.ts";
import { createManyPerStepRunner } from "../runners/createManyPerStepRunner.ts";
import { createOneAtATimeRunner } from "../runners/createOneAtATimeRunner.ts";
import { createOnePerStepRunner } from "../runners/createOnePerStepRunner.ts";
import { createUnorderedRunner } from "../runners/createUnorderedRunner.ts";
import { assertIsIteratorResult } from "../utils/iterable.ts";

/**
 * The pipeline of every order: `concurrent` runners (the order's own) over
 * the same `jobs`, and the items they yield, as they come. Nothing runs
 * before the first read, which starts the jobs (`createJobLanes`).
 *
 * Each time round, every runner with no call pending is called, and the
 * first call to answer ends the wait: what the runners have yielded by then
 * goes to the reader, and a runner that has returned is taken out. A call
 * stays in `pending` until it answers, so a slow runner is never called
 * twice, and its error is found by the wait of whichever round it comes in.
 * An abort ends the wait at once.
 */
export async function* createPipelineGenerator(
  source: AnyIterator,
  options: SplitYieldedOptions,
): AsyncGenerator<unknown, undefined, void> {
  const aborted = Promise.withResolvers<never>();
  const { signal } = options;
  const onAbort = () => aborted.reject(signal.reason);
  // Nobody may be waiting for it.
  aborted.promise.catch(ignoreError);
  signal.addEventListener("abort", onAbort);
  let generators: Array<AsyncGenerator<unknown, void, void>> = [];
  let pending = new Map<AsyncGenerator, Promise<IteratorResult<unknown>>>();
  let starting: Promise<NotEmptyArray<NotEmptyArray<PipelineJob>>> | undefined;
  let failed = false;

  try {
    starting = createJobLanes(source, options);
    const jobs = await Promise.race([starting, aborted.promise]);
    let createRunner: (
      jobs: NotEmptyArray<NotEmptyArray<PipelineJob>>,
    ) => AsyncGenerator;
    switch (options.order) {
      case "one-per-step": {
        createRunner = createOnePerStepRunner;
        break;
      }
      case "many-per-step": {
        createRunner = createManyPerStepRunner;
        break;
      }
      case "unordered": {
        createRunner = createUnorderedRunner;
      }
    }
    if (options.concurrent === 1) createRunner = createOneAtATimeRunner; // whatever the order: nothing runs beside it, so nothing goes on before it is asked
    for (let i = 0; i < options.concurrent; i++) {
      generators.push(createRunner(jobs));
    }

    const resolved: unknown[] = [];
    while (generators.length) {
      for (const generator of generators) {
        if (pending.has(generator)) continue;
        pending.set(
          generator,
          generator.next().then((result) => {
            pending.delete(generator);
            if (result.done) {
              removeAt(generators, generators.indexOf(generator));
            } else {
              resolved.push(result.value);
            }
            return result;
          }),
        );
      }
      await Promise.race([...pending.values(), aborted.promise]);
      signal.throwIfAborted(); // a callback in another runner may have aborted since that answer: its item isn't given
      while (resolved.length) yield resolved.shift(); // what comes while the reader holds an item goes to it too, before a runner is called again: that call may fail
    }
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    // Or a signal that lives on would keep the pipeline.
    signal.removeEventListener("abort", onAbort);
    // Every generator that is left is closed, the source's included. After
    // an abort during `createJobLanes`, that is once the jobs have started.
    const closing = starting?.then((jobs) =>
      signal.aborted
        ? jobs.flat().forEach(PipelineJob.closeAtOnce) // each is told at once: a callback may never answer
        : PipelineJob.closeInOrder(jobs.flat()),
    );
    // After an abort nothing waits, for the jobs to start either.
    if (signal.aborted) closing?.catch(ignoreError);
    else if (failed) await closing?.catch(ignoreError); // the first error is the caller's, as in `for…of`: not the one of closing after it
    else await closing;
  }
}

/**
 * Calls every operator and starts its generators, at the first
 * read, each up to what it says first, and then reads the source's first
 * item. If an operator has returned at once, as `take(0)` does, or has
 * failed, nothing is read: the runners close what is above it.
 *
 * In "many-per-step" and "unordered" an operator has `concurrent`
 * generators, or fewer when it says so itself (its `copies`); in
 * "one-per-step" it has one
 * (`getOperatorJobCopiesCount`).
 */
async function createJobLanes(
  source: AnyIterator,
  options: SplitYieldedOptions,
): Promise<NotEmptyArray<NotEmptyArray<PipelineJob>>> {
  const matrix = createPipelineJobMatrix(options);
  const operators = matrix.flat();
  await Promise.all(operators.map((job) => job.next()));
  // The last operator's first, so that a runner finds the job furthest down.
  matrix.reverse();
  const sourceJob = new PipelineJob(
    matrix.length,
    sourceToOperator(source),
    true,
  );
  matrix.push([sourceJob]);
  const failed = operators.some(PipelineJob.isThrown);
  const wantsItems = !failed && !operators.some(PipelineJob.isDone);
  if (wantsItems) await sourceJob.next();
  else if (failed) await closeSource(source).catch(ignoreError); // the operator's error is the caller's: not the one of closing after it
  else await source.return?.(); // its generator never starts, so it closes nothing
  return matrix;
}

async function closeSource(source: AnyIterator) {
  await source.return?.();
}

function createPipelineJobMatrix(
  options: SplitYieldedOptions,
): NotEmptyArray<NotEmptyArray<PipelineJob>> {
  const depth = options.operators.length;
  const jobs: PipelineJob[][] = new Array(depth);
  for (let i = 0; i < depth; i++) {
    const init = getAt(options.operators, i);
    const { run, copies } = init();
    const total = getOperatorJobCopiesCount(options, copies);
    const job: PipelineJob[] = new Array(total);
    for (let j = 0; j < total; j++) {
      job[j] = new PipelineJob(depth - 1 - i, run());
    }
    jobs[i] = job;
  }
  return jobs as NotEmptyArray<NotEmptyArray<PipelineJob>>;
}

function getOperatorJobCopiesCount(
  { order, concurrent }: SplitYieldedOptions,
  copies: number | undefined,
) {
  if (order === "one-per-step") return 1;
  return Math.min(copies ?? concurrent, concurrent);
}

/**
 * The source as an operator that only writes: each `next()` reads one item.
 * An item that is a `Promise` is awaited, as one an operator gives is.
 */
async function* sourceToOperator(
  iterator: AnyIterator,
): IYieldedOperator<unknown> {
  let isOpen = false; // not while it reads: one that ends or fails by itself isn't closed, as `for…of` doesn't close it
  try {
    let next = await iterator.next();
    assertIsIteratorResult(next);
    while (!next.done) {
      isOpen = true;
      yield { type: "WRITE", data: await next.value };
      isOpen = false;
      next = await iterator.next();
      assertIsIteratorResult(next);
    }
  } finally {
    if (isOpen) await iterator.return?.();
  }
}
