// The jobs of a pipeline, `jobs[step][copy]`: a `PipelineJob` for each
// generator, the last operator's copies first, and the source's one job at
// the end. They are made in two parts:
//
// - `createGeneratorLanes`, when `Yielded` is called: it calls every
//   operator, so what an operator throws as it is called, and a
//   `maxConcurrent` that is no count, are thrown there, before the source is
//   opened;
// - `createJobLanes`, at the first read: a job for each generator.

import type { NonEmptyArray } from "../utils/array.ts";
import { assertIsIteratorResult } from "../utils/iterable.ts";
import type { IYieldedOperator } from "../protocol.ts";
import { PipelineJob } from "./PipelineJob.ts";
import { asCount, type SplitYieldedOptions } from "./options.ts";
import type { AnyIterator } from "./source.ts";

/**
 * Calls every operator and makes its generators, none of them started: an
 * array for each operator, in the order they were given.
 *
 * In "many-per-step" and "unordered" an operator has `concurrent`
 * generators, or fewer when it says so itself (its `maxConcurrent`); in
 * "one-per-step" it has one (`getOperatorJobCopiesCount`).
 */
export function createGeneratorLanes({
  operators,
  order,
  concurrent,
}: SplitYieldedOptions): IYieldedOperator<any>[][] {
  return operators.map((init) => {
    const { run, maxConcurrent } = init();
    const length = getOperatorJobCopiesCount(
      { order, concurrent },
      maxConcurrent,
    );
    return Array.from({ length }, () => run());
  });
}

/** A job for each generator, and the source's job. None of them has started. */
export function createJobLanes(
  source: AnyIterator,
  generators: IYieldedOperator<any>[][],
  onAnswer: (job: PipelineJob, thrown?: { error: unknown }) => void,
): NonEmptyArray<NonEmptyArray<PipelineJob>> {
  const lastStep = generators.length - 1;
  const jobs = generators
    .map((copies, i) =>
      copies.map(
        (generator) => new PipelineJob(lastStep - i, generator, onAnswer),
      ),
    )
    .reverse(); // the last operator's first, so that a runner finds the job furthest down
  const read = sourceToOperator(source);
  jobs.push([new PipelineJob(jobs.length, read, onAnswer, true)]);
  return jobs as NonEmptyArray<NonEmptyArray<PipelineJob>>;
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
    if (isOpen && iterator.return) {
      assertIsIteratorResult(await iterator.return()); // its answer is checked as the one from `next()` is
    }
  }
}
