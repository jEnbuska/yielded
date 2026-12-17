import { resolve } from "./operators/resolve.ts";
import { batch } from "./operators/batch.ts";
import { drop } from "./operators/drop.ts";
import { dropLast } from "./operators/dropLast.ts";
import { filter } from "./operators/filter.ts";
import { flat } from "./operators/flat.ts";
import { flatMap } from "./operators/flatMap.ts";
import { map } from "./operators/map.ts";
import { mapPairwise } from "./operators/mapPairwise.ts";
import { compose } from "./operators/compose.ts";
import { take } from "./operators/take.ts";
import { takeWhile } from "./operators/takeWhile.ts";
import { tap } from "./operators/tap.ts";
import type { IYieldedCompose, IYieldedPipe } from "./overloads.ts";
import type { IOperatorInput } from "./runner/protocol.ts";
import { splitOptions } from "./runner/options.ts";
import { createResult } from "./runner/result.ts";
import { assertIsAbortSignal, openSource } from "./runner/source.ts";
import { startPipeline } from "./runner/start.ts";
import type { IYieldedOptions } from "./types.ts";
import { ignoreError } from "./utils/ignoreError.ts";

/**
 * The pipeline: a source, a signal, and a runner with the operators, to which
 * `Yielded.compose(…)` is one like any other.
 *
 * `next()` asks the last operator for an item, and one that wants nothing,
 * such as `take(0)`, never reaches the source. From there on `takeTurns` lets
 * one operator go on at a time, always the furthest down that can. The source
 * comes after all of them.
 */
function run(source: unknown, ...rest: unknown[]): unknown {
  const { operators: all, options } = splitOptions<IYieldedOptions>(rest);
  // All of them in one, which has the runners. It also gives the runner here
  // an operator to start at when there are none.
  const operators =
    options?.concurrent !== undefined ||
    options?.order !== undefined ||
    all.length === 0
      ? [compose(...all, { ...options })]
      : all;
  // Without one, a signal of its own that nothing aborts: a shared one would
  // hold on to the listener of each pipeline that isn't read to its end.
  const signal =
    options?.signal === undefined
      ? new AbortController().signal
      : options.signal;
  assertIsAbortSignal(signal);

  /** The `next()` that is running. */
  let reading: PromiseWithResolvers<IOperatorInput> | undefined;
  /** An item of the source, until the first operator takes it. */
  let arrived: IOperatorInput | undefined;
  let isSourceBusy = false;
  let isFinished = false;
  let isScheduled = false;
  /** An error from between two calls of `next()`. The later one gives it. */
  let failure: { error: unknown } | undefined;

  const takeTurns = () => {
    isScheduled = false;
    try {
      while (true) {
        if (isFinished) return;
        signal.throwIfAborted();
        const output = runner.output();
        if (reading && output) {
          if (output.done) finish();
          else runner.take();
          reading.resolve(output);
          reading = undefined;
        } else if (runner.furthest() !== -1) {
          runner.goOn();
        } else if (arrived && runner.wantsItem()) {
          runner.give(arrived);
          arrived = undefined;
        } else if (runner.wantsItem() && !isSourceBusy) {
          isSourceBusy = true;
          readSource().then((input) => {
            isSourceBusy = false;
            arrived = input;
            schedule();
          }, stop);
        } else return;
      }
    } catch (error) {
      stop(error);
    }
  };
  // Not at once: what settles at the same time is then known too, and the
  // furthest down of it goes first.
  const schedule = () => {
    if (isScheduled) return;
    isScheduled = true;
    queueMicrotask(takeTurns);
  };

  const runner = startPipeline(source, operators, { signal }, schedule, () =>
    closeSource(),
  );
  // In this order: a source that is refused throws here, before anything
  // listens.
  const { readSource, closeSource } = openSource(source);
  signal.addEventListener("abort", schedule);

  const finish = () => {
    isFinished = true;
    // Or a signal that lives on would keep the pipeline.
    signal.removeEventListener("abort", schedule);
  };
  const stop = (error: unknown) => {
    if (isFinished) return;
    finish();
    runner.fail(error);
    const reject = () => {
      if (reading) reading.reject(error);
      else failure = { error };
    };
    const closing = closeSource();
    // `error` is the one to report, also if closing fails. After an abort
    // nothing waits for the source, which may never close.
    if (signal.aborted) closing?.catch(ignoreError);
    if (signal.aborted || !closing) reject();
    else closing.then(reject, reject);
  };

  const next = async (): Promise<IOperatorInput> => {
    if (failure) {
      const { error } = failure;
      failure = undefined;
      throw error;
    }
    signal.throwIfAborted();
    if (isFinished) return { done: true, value: undefined };
    reading = Promise.withResolvers();
    runner.ask();
    schedule();
    return reading.promise;
  };

  // One call runs at a time, in the order they were made.
  let running: Promise<unknown> = Promise.resolve();
  const inTurn = (call: () => Promise<IOperatorInput>) => {
    const result = running.then(call);
    running = result.catch(ignoreError);
    return result;
  };
  return createResult({
    next: () => inTurn(next),
    return: () =>
      inTurn(async () => {
        finish();
        runner.close();
        await closeSource();
        return { done: true, value: undefined };
      }),
  });
}

const yieldedOperators = {
  /** Gives what `mapper(item, index)` returns for each item. */
  map,
  /** Gives the items `predicate(item, index)` returns a truthy value for. */
  filter,
  /** Calls `callback(item, index)` with each item, and gives it unchanged. */
  tap,
  /** Gives the first `count` items, then closes the source. */
  take,
  /** Gives items until `predicate(item, index)` is falsy for one. */
  takeWhile,
  /** Gives every item after the first `count`. */
  drop,
  /** Gives every item but the last `count`. */
  dropLast,
  /** Gives the items of each item that is an array, `depth` levels deep. */
  flat,
  /** Gives each item of the iterable `mapper(item, index)` returns. */
  flatMap,
  /** Gives what `mapper(previous, next)` returns for each pair of items. */
  mapPairwise,
  /**
   * Gives arrays of items: a falsy `predicate(group, next, index)` starts a
   * new one.
   */
  batch,
  /**
   * The same operator, with its callback's `Promise`s awaited, one at a time
   * and in order, unless it's in a `Yielded.compose(…, { concurrent })`.
   */
  resolve,
  /**
   * One operator made of several, to give them a name or to use them again.
   * With `{ concurrent: count }` it works on up to `count` items at once, and
   * gives each on as it's ready, so not in the source's order.
   */
  compose: compose as IYieldedCompose,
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
export const Yielded: IYieldedPipe & typeof yieldedOperators = Object.assign(
  run as IYieldedPipe,
  yieldedOperators,
);
