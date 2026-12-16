import { resolve } from "./operators/resolve.ts";
import { batch } from "./operators/batch.ts";
import { drop } from "./operators/drop.ts";
import { dropLast } from "./operators/dropLast.ts";
import { filter } from "./operators/filter.ts";
import { flat } from "./operators/flat.ts";
import { flatMap } from "./operators/flatMap.ts";
import { map } from "./operators/map.ts";
import { mapPairwise } from "./operators/mapPairwise.ts";
import { parallel } from "./operators/parallel.ts";
import { take } from "./operators/take.ts";
import { takeWhile } from "./operators/takeWhile.ts";
import { tap } from "./operators/tap.ts";
import type { IYieldedParallel, IYieldedPipe } from "./overloads.ts";
import { createPipeline } from "./runner/pipeline.ts";
import { createResult } from "./runner/result.ts";
import { assertIsAbortSignal, isIterator } from "./runner/source.ts";
import { startSteps } from "./runner/step.ts";
import type { IYieldedOptions } from "./types.ts";
import { ignoreError } from "./utils/ignoreError.ts";

/** Never aborted, so the loop checks a signal whether or not one was given. */
const defaultSignal = new AbortController().signal;

/**
 * The options are the last argument, when it isn't an operator. A generator
 * isn't either: it's an operator that was called, which `startSteps` refuses.
 */
function split(rest: unknown[]) {
  const last = rest.at(-1);
  const hasOptions =
    rest.length > 0 && typeof last !== "function" && !isIterator(last);
  const options = (hasOptions ? last : undefined) as
    | IYieldedOptions
    | undefined;
  const signal = options?.signal === undefined ? defaultSignal : options.signal;
  assertIsAbortSignal(signal);
  return { operators: hasOptions ? rest.slice(0, -1) : rest, signal };
}

/**
 * The operators started. If one can't be, a source that is an iterator, and
 * so open already, is closed.
 */
function started(operators: unknown[], source: unknown) {
  try {
    return startSteps("Yielded(source, …operators)", operators);
  } catch (error) {
    if (isIterator(source)) {
      new Promise((settle) => settle(source.return?.())).catch(ignoreError);
    }
    throw error;
  }
}

/**
 * The runner's entry. To it there is a source, the options, and operators:
 * `Yielded.parallel(count, …)` is one like any other. One loop runs them all
 * (`runner/pipeline.ts`), whatever the source is. Nothing is read here.
 */
function run(source: unknown, ...rest: unknown[]): unknown {
  const { operators, signal } = split(rest);
  const steps = started(operators, source);
  return createResult(createPipeline(source, steps, signal));
}

const operators = {
  map,
  filter,
  tap,
  take,
  takeWhile,
  drop,
  dropLast,
  flat,
  flatMap,
  mapPairwise,
  batch,
  resolve,
  /**
   * One operator made of its own: it runs up to `count` copies of them, so up to
   * `count` items are in flight at once, and gives each on as it's ready, so
   * not in the source's order. An operator that remembers the items before,
   * such as `take`, `batch` or an `index`, remembers those of its own copy.
   */
  parallel: parallel as IYieldedParallel,
};

/**
 * `Yielded(source, …operators, options?)` runs `source` through the operators
 * and returns the pipeline, whose resolvers (`toArray()`, `reduce()`,
 * `find()`, …) read it and give a `Promise` of the result. The source can be
 * sync or async. It is lazy: nothing is read before a resolver, or the
 * pipeline's own `next()`, asks for it.
 *
 * A callback's `Promise` is an item like any other, until
 * `Yielded.resolve(operator)` awaits it.
 *
 * @example
 * ```ts
 * await Yielded(
 *   [1, 2, 3, 4],
 *   Yielded.filter((n) => n % 2 === 0),
 *   Yielded.map((n) => n * 10),
 * ).toArray();
 * // => [20, 40]
 *
 * await Yielded(
 *   ["a", "b"],
 *   Yielded.resolve(Yielded.map((id) => load(id))),
 * ).toArray();
 * ```
 */
export const Yielded: IYieldedPipe & typeof operators = Object.assign(
  run as IYieldedPipe,
  operators,
);
