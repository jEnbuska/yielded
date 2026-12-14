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
import {
  asyncPipeline,
  syncPipeline,
  type IAsyncStep,
} from "./runner/pipeline.ts";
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
import { createStep, type IAnyOperator, type IStep } from "./runner/step.ts";
import type { IYieldedOptions } from "./types.ts";
import { describe } from "./utils/describe.ts";
import { ignoreError } from "./utils/ignoreError.ts";

// An operator is a generator object, so it can run in one pipeline only.
const used = new WeakSet<object>();

/**
 * Starts an operator up to its first `yield`, which reads no item and calls
 * no callback: it checks the operator's arguments, and says whether it is a
 * `Yielded.await()`. A parallel block is one operator, with its own started.
 */
function start(operator: unknown, index: number): IAsyncStep {
  if (isParallelBlock(operator)) {
    const { count, operators } = readParallelBlock(operator);
    return { parallelCount: count, steps: operators.map(start) };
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
  return createStep(operator as IAnyOperator);
}

/** A `Yielded.await()` or a `Yielded.parallel(count, …)`. */
const isAsyncStep = (step: IAsyncStep) => "steps" in step || step.isAwaited;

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
 * The runner's entry. It decides first whether the pipeline is sync or async:
 * async when the source is, or when an operator is a `Yielded.await()` or a
 * `Yielded.parallel(count, …)`. Nothing is read here: the pipeline pulls
 * from its last operator once it is read (`runner/pipeline.ts`).
 */
function run(source: unknown, ...rest: unknown[]): unknown {
  const { operators, options } = split(rest);
  const signal = toAbortSignal(options?.signal);
  if (isAsyncSource(source)) {
    const input = asyncInput(source, signal);
    const steps = started(operators, input);
    return createAsyncResult(
      asyncOutput(asyncPipeline(input, steps, 1), signal),
    );
  }
  const input = syncInput(source, signal);
  const steps = started(operators, input);
  const firstAsync = steps.findIndex(isAsyncStep);
  if (firstAsync < 0) {
    return createSyncResult(syncOutput(syncPipeline(input, steps as IStep[])));
  }
  // The operators before the first await are a sync pipeline of their own,
  // which the async one pulls from.
  const before = syncPipeline(input, steps.slice(0, firstAsync) as IStep[]);
  const pipeline = asyncPipeline(before, steps.slice(firstAsync), 1);
  return createAsyncResult(asyncOutput(pipeline, signal));
}

/** Every operator started. One that refuses its arguments closes the input. */
function started(operators: unknown[], input: { close(): unknown }) {
  try {
    return operators.map(start);
  } catch (error) {
    new Promise((resolve) => resolve(input.close())).catch(ignoreError);
    throw error;
  }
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
