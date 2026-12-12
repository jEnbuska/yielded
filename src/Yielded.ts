import { awaited } from "./operators/awaited.ts";
import { batch } from "./operators/batch.ts";
import { drop } from "./operators/drop.ts";
import { dropLast } from "./operators/dropLast.ts";
import { filter } from "./operators/filter.ts";
import { flat } from "./operators/flat.ts";
import { flatMap } from "./operators/flatMap.ts";
import { map } from "./operators/map.ts";
import { mapPairwise } from "./operators/mapPairwise.ts";
import {
  isParallelBlock,
  parallel,
  readParallelBlock,
} from "./operators/parallel.ts";
import { take } from "./operators/take.ts";
import { takeWhile } from "./operators/takeWhile.ts";
import { tap } from "./operators/tap.ts";
import type { IYieldedParallel, IYieldedPipe } from "./overloads.ts";
import { END } from "./runner/protocol.ts";
import { createAsyncResult, createSyncResult } from "./runner/result.ts";
import {
  asyncOutput,
  guardAsync,
  guardSync,
  isAsyncSource,
  isIterator,
  openAsync,
  openSync,
  toAbortSignal,
} from "./runner/source.ts";
import {
  asyncStage,
  parallelStage,
  syncStage,
  type IAnyIterator,
} from "./runner/stages.ts";
import type { IAnyOperator } from "./runner/step.ts";
import type { IYieldedOptions } from "./types.ts";
import { describe } from "./utils/describe.ts";
import { ignoreError } from "./utils/ignoreError.ts";

type IPlacedOperator = { operator: IAnyOperator; parallelCount: number };

// An operator is a generator object, so it can run in one pipeline only.
const used = new WeakSet<object>();

/** The operators in the order they run, each with its block's `count`. */
function placed(operators: unknown[], parallelCount = 1): IPlacedOperator[] {
  return operators.flatMap((operator, index): IPlacedOperator[] => {
    if (isParallelBlock(operator)) {
      const block = readParallelBlock(operator);
      return placed(block.operators, block.count);
    }
    if (!isIterator(operator)) {
      throw new TypeError(
        `Yielded(source, …operators): operator ${index + 1} must be an operator, such as Yielded.map(mapper), but got ${describe(operator)}`,
      );
    }
    if (used.has(operator)) {
      throw new TypeError(
        `Yielded(source, …operators): operator ${index + 1} is already in a pipeline. An operator works in one pipeline only: call Yielded.map(mapper) again for the next one`,
      );
    }
    used.add(operator);
    return [{ operator: operator as IAnyOperator, parallelCount }];
  });
}

/** The options are the last argument, when it isn't an operator. */
function split(rest: unknown[]) {
  const last = rest.at(-1);
  const hasOptions =
    rest.length > 0 && !isIterator(last) && !isParallelBlock(last);
  return {
    operators: hasOptions ? rest.slice(0, -1) : rest,
    options: (hasOptions ? last : undefined) as IYieldedOptions | undefined,
  };
}

/**
 * The runner. It opens the source, then starts every operator up to its first
 * `yield`, which reads no item and calls no callback. Each becomes a stage
 * that reads from the one before it, so the last operator is asked first and
 * nothing is read that it doesn't need. A stage is sync until the source or an
 * operator is async, and async from there on.
 */
function run(source: unknown, ...rest: unknown[]): unknown {
  const { operators, options } = split(rest);
  const signal = toAbortSignal(options?.signal);
  const steps = placed(operators);

  let isAsync = isAsyncSource(source);
  let stream: IAnyIterator = isAsync ? openAsync(source) : openSync(source);
  if (signal) {
    stream = isAsync
      ? guardAsync(stream as AsyncIterator<unknown>, signal)
      : guardSync(stream as Iterator<unknown>, signal);
  }
  try {
    for (const { operator, parallelCount } of steps) {
      const first = operator.next();
      const isAwaited = !first.done && first.value.awaited;
      isAsync ||= isAwaited;
      if (!isAsync) {
        stream = syncStage(stream as Iterator<unknown>, operator, first);
      } else if (isAwaited && parallelCount > 1) {
        stream = parallelStage(stream, operator, first, parallelCount);
      } else stream = asyncStage(stream, operator, first);
    }
  } catch (error) {
    // An operator refused its arguments: nothing will read the source.
    new Promise((resolve) => resolve(stream.return?.())).catch(ignoreError);
    throw error;
  }
  return isAsync
    ? createAsyncResult(asyncOutput(stream, signal))
    : createSyncResult(stream as Iterator<unknown>);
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
   * Its operators run as they would outside it, except that each
   * `Yielded.await()` among them has up to `count` items in flight at once
   * and gives each on as it settles, so not in the source's order.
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
