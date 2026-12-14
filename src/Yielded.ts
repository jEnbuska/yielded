import { awaited } from "./operators/awaited.ts";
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
import { asyncPipeline, syncPipeline } from "./runner/pipeline.ts";
import { END } from "./runner/protocol.ts";
import { createAsyncResult, createSyncResult } from "./runner/result.ts";
import {
  asyncInput,
  asyncOutput,
  isAsyncSource,
  isIterator,
  syncInput,
  syncOutput,
  toAbortSignal,
} from "./runner/source.ts";
import { startSteps } from "./runner/step.ts";
import type { IYieldedOptions } from "./types.ts";
import { ignoreError } from "./utils/ignoreError.ts";

/** The options are the last argument, when it isn't an operator. */
function split(rest: unknown[]) {
  const last = rest.at(-1);
  const hasOptions = rest.length > 0 && !isIterator(last);
  return {
    operators: hasOptions ? rest.slice(0, -1) : rest,
    options: (hasOptions ? last : undefined) as IYieldedOptions | undefined,
  };
}

/** The operators started. One that refuses its arguments closes the input. */
function started(operators: unknown[], input: { close(): unknown }) {
  try {
    return startSteps("Yielded(source, …operators)", operators);
  } catch (error) {
    new Promise((resolve) => resolve(input.close())).catch(ignoreError);
    throw error;
  }
}

/**
 * The runner's entry. To it there is a source, the options, and operators:
 * `Yielded.parallel(count, …)` is one like any other. All it decides is
 * whether the sync or the async loop runs them (`runner/pipeline.ts`): the
 * async one when the source is async or an operator says the runner has to
 * await for it, as `Yielded.await()` and `Yielded.parallel(count, …)` do.
 * Nothing is read here.
 */
function run(source: unknown, ...rest: unknown[]): unknown {
  const { operators, options } = split(rest);
  const signal = toAbortSignal(options?.signal);
  if (isAsyncSource(source)) {
    const input = asyncInput(source, signal);
    const steps = started(operators, input);
    return createAsyncResult(asyncOutput(asyncPipeline(input, steps), signal));
  }
  const input = syncInput(source, signal);
  const steps = started(operators, input);
  return steps.some((step) => step.isAwaited)
    ? createAsyncResult(asyncOutput(asyncPipeline(input, steps), signal))
    : createSyncResult(syncOutput(syncPipeline(input, steps)));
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
  /**
   * The one operator that awaits: `Promise<T>` in, `T` out, and the pipeline
   * is async from here on. One item at a time, in order, unless it's inside
   * `Yielded.parallel(count, …)`.
   */
  await: awaited,
  /**
   * One operator made of its own: they run as they would outside it, except
   * that each `Yielded.await()` among them has up to `count` items in flight
   * at once and gives each on as it settles, so not in the source's order.
   * It makes the pipeline async, with or without an await inside it.
   */
  parallel: parallel as IYieldedParallel,
};

const constants: {
  /** What an operator that yielded `end: true` gets when the source ends. */
  readonly END: typeof END;
} = { END };

/**
 * `Yielded(source, …operators, options?)` runs `source` through the operators
 * and returns the pipeline, whose resolvers (`toArray()`, `reduce()`,
 * `find()`, …) read it. It is lazy: nothing is read before a resolver, or the
 * pipeline's own `next()`, asks for it.
 *
 * Every operator is sync. A callback's `Promise` is an item like any other
 * until `Yielded.await()` awaits it, and that is what makes a pipeline async.
 *
 * @example
 * ```ts
 * Yielded(
 *   [1, 2, 3, 4],
 *   Yielded.filter((n) => n % 2 === 0),
 *   Yielded.map((n) => n * 10),
 * ).toArray();
 * // => [20, 40]
 *
 * await Yielded(
 *   ["a", "b"],
 *   Yielded.map((id) => load(id)),
 *   Yielded.await(),
 * ).toArray();
 * ```
 */
export const Yielded: IYieldedPipe & typeof operators & typeof constants =
  Object.assign(run as IYieldedPipe, operators, constants);
