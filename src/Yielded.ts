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
import type {
  IYieldedFilter,
  IYieldedFlat,
  IYieldedParallel,
  IYieldedPipe,
} from "./overloads.ts";
import {
  close,
  fail,
  goOn,
  unexpectedMessage,
  type IAnyOperator,
  type ICreateOperator,
  type IOperatorInput,
  type IOperatorResult,
} from "./runner/protocol.ts";
import { createResult } from "./runner/result.ts";
import {
  assertIsAbortSignal,
  isIterator,
  isPromisedSource,
  open,
} from "./runner/source.ts";
import type { IYieldedOptions } from "./types.ts";
import { ignoreError } from "./utils/ignoreError.ts";

/**
 * The options are the last argument, when it isn't an operator. A generator
 * isn't either: it's an operator that was called, which can't be started.
 */
function split(rest: unknown[]) {
  const last = rest.at(-1);
  const hasOptions =
    rest.length > 0 && typeof last !== "function" && !isIterator(last);
  const options = (hasOptions ? last : undefined) as
    | IYieldedOptions
    | undefined;
  // Without one, a signal of its own that nothing aborts: a shared one would
  // hold on to the listener of each pipeline that isn't read to its end.
  const signal =
    options?.signal === undefined
      ? new AbortController().signal
      : options.signal;
  assertIsAbortSignal(signal);
  const operators = (
    hasOptions ? rest.slice(0, -1) : rest
  ) as ICreateOperator<any>[];
  return { operators, signal };
}

/**
 * The runner. To it there is a source, a signal, and operators:
 * `Yielded.parallel(count, …)` is one like any other.
 *
 * One value is in the pipeline at a time: `input`, at the operator `index`.
 * The inner loop stays at that operator while it only wants an answer:
 *
 * - TAP: its data, as it is;
 * - RESOLVE: what its data resolves to.
 *
 * The outer loop moves one operator at a time, and never skips one:
 *
 * - READ: back to the operator before it, or to the source before the first;
 * - WRITE: on to the next operator with the item, or out after the last;
 * - it has returned: what is before it is closed, and the next operator is told
 *   that there is nothing more, as it is when the source ends.
 *
 * It starts at the last operator, so one that wants nothing, such as
 * `take(0)`, never reaches the source.
 */
function run(source: unknown, ...rest: unknown[]): unknown {
  const { operators, signal } = split(rest);
  // The loop needs an operator to start at.
  if (operators.length === 0) operators.push(() => map((item) => item));
  const generators: IAnyOperator[] = [];
  /** The first message of each, until the loop gets to it. */
  const started: IOperatorResult[] = [];
  try {
    for (const operator of operators) {
      const generator = operator(signal);
      generators.push(generator);
      // One that refuses its arguments throws here.
      started.push(generator.next());
    }
  } catch (error) {
    // Nothing is opened yet, but a source that is an iterator was given open.
    // `error` is what is thrown, also if closing it throws or rejects.
    if (isIterator(source)) {
      new Promise((settle) => settle(source.return?.())).catch(ignoreError);
    }
    throw error;
  }
  const last = generators.length - 1;

  // A Promise's source is opened at the first read, once it has resolved.
  let iterator = isPromisedSource(source) ? undefined : open(source);
  let isSourceOpen = true;

  // The loop awaits one thing at a time, so one listener is enough: it rejects
  // whatever that is.
  let interrupt: (reason: unknown) => void = () => {};
  const onAbort = () => interrupt(signal.reason);
  signal.addEventListener("abort", onAbort);
  // Once nothing more is read, or a signal that lives on would keep all of this.
  const stopListening = () => signal.removeEventListener("abort", onAbort);
  /** Awaits `value`, or rejects as soon as the signal is aborted. */
  const orAbort = <T>(value: T) =>
    new Promise<Awaited<T>>((settle, reject) => {
      interrupt = reject;
      Promise.resolve(value).then(settle, reject);
      // What gave `value` may have aborted it, before this was listening.
      signal.throwIfAborted();
    });

  const readSource = async (): Promise<IOperatorInput> => {
    try {
      iterator ??= open(await orAbort(source));
      const item = await orAbort(iterator.next());
      if (item.done) isSourceOpen = false;
      return item;
    } catch (error) {
      // A source that failed isn't closed, just as `for…of` doesn't close it.
      // After an abort it hasn't failed: it is still reading.
      if (!signal.aborted) isSourceOpen = false;
      throw error;
    }
  };
  const closeSource = async () => {
    if (!isSourceOpen) return;
    // Before the call, so it is closed only once, even if that throws.
    isSourceOpen = false;
    await iterator?.return?.();
  };
  /** Closes what operator `index` reads from, the nearest first. */
  const closeBefore = async (index: number) => {
    for (const generator of generators.slice(0, index).reverse()) {
      close(generator);
    }
    await closeSource();
  };

  const read = async (): Promise<IOperatorInput> => {
    let index = last;
    let input: IOperatorInput = goOn;
    while (index <= last) {
      signal.throwIfAborted();
      const generator = generators[index]!;
      // The end is a return(), so a `finally` block can give what it holds.
      let result =
        started[index] ??
        (input.done ? generator.return() : generator.next(input.value));
      // Only once: from now on the operator itself says what is next.
      started[index] = undefined;

      // Stay at this operator while it only wants an answer.
      while (result.value?.type === "TAP" || result.value?.type === "RESOLVE") {
        const { type, data } = result.value;
        const answer: unknown = type === "RESOLVE" ? await orAbort(data) : data;
        // A callback whose answer this is may have aborted it.
        signal.throwIfAborted();
        result = generator.next(answer);
      }

      // Then move: back for an item, or on with one, or on with the end.
      const message = result.value;
      if (message?.type === "READ") {
        if (index === 0) input = await readSource();
        else {
          // That one stopped at its last WRITE, and has no item to get.
          index--;
          input = goOn;
        }
        continue;
      }
      if (message?.type === "WRITE") {
        input = { done: false, value: message.data };
      } else if (result.done) {
        // First, so the source is closed before any later callback runs.
        await orAbort(closeBefore(index));
        input = { done: true, value: undefined };
      } else {
        throw unexpectedMessage(message);
      }
      index++;
    }
    // Out after the last operator.
    return input;
  };

  // One call runs at a time, in the order they were made: the loop is in
  // the middle of an operator while it awaits.
  let running: Promise<unknown> = Promise.resolve();
  const inTurn = (call: () => Promise<IOperatorInput>) => {
    const result = running.then(call);
    running = result.catch(ignoreError);
    return result;
  };
  return createResult({
    next: () =>
      inTurn(async () => {
        try {
          const result = await read();
          if (result.done) stopListening();
          return result;
        } catch (error) {
          stopListening();
          // Or a later next() would go on from the message of a closed one.
          started.length = 0;
          for (const generator of generators.toReversed())
            fail(generator, error);
          // `error` is the one to report, also if closing fails.
          const closing = closeSource().catch(ignoreError);
          // A source that is still reading closes after that, if ever.
          if (!signal.aborted) await closing;
          throw error;
        }
      }),
    return: () =>
      inTurn(async () => {
        stopListening();
        started.length = 0;
        // Every one of them.
        await closeBefore(generators.length);
        return { done: true, value: undefined };
      }),
  });
}

/**
 * `Yielded.map(mapper)` is a function that starts `map(mapper)`: a generator
 * can't be copied, and `Yielded.parallel` runs several of each operator.
 */
const startable =
  <TArgs extends unknown[], TOperator>(
    operator: (...args: TArgs) => TOperator,
  ) =>
  (...args: TArgs) =>
  (_signal: AbortSignal) =>
    operator(...args);

/** The same for an operator that starts others, which it gives the signal. */
const startableWithSignal =
  <TArgs extends unknown[], TOperator>(
    operator: (signal: AbortSignal, ...args: TArgs) => TOperator,
  ) =>
  (...args: TArgs) =>
  (signal: AbortSignal) =>
    operator(signal, ...args);

const yieldedOperators = {
  /** Gives what `mapper(item, index)` returns for each item. */
  map: startable(map),
  /** Gives the items `predicate(item, index)` returns a truthy value for. */
  filter: startable(filter) as IYieldedFilter,
  /** Calls `callback(item, index)` with each item, and gives it unchanged. */
  tap: startable(tap),
  /** Gives the first `count` items, then closes the source. */
  take: startable(take),
  /** Gives items until `predicate(item, index)` is falsy for one. */
  takeWhile: startable(takeWhile),
  /** Gives every item after the first `count`. */
  drop: startable(drop),
  /** Gives every item but the last `count`. */
  dropLast: startable(dropLast),
  /** Gives the items of each item that is an array, `depth` levels deep. */
  flat: startable(flat) as IYieldedFlat,
  /** Gives each item of the iterable `mapper(item, index)` returns. */
  flatMap: startable(flatMap),
  /** Gives what `mapper(previous, next)` returns for each pair of items. */
  mapPairwise: startable(mapPairwise),
  /**
   * Gives arrays of items: a falsy `predicate(group, next, index)` starts a
   * new one.
   */
  batch: startable(batch),
  /**
   * The same operator, with its callback's `Promise`s awaited, one at a time
   * and in order, unless it's inside `Yielded.parallel(count, …)`.
   */
  resolve: startableWithSignal(resolve),
  /**
   * One operator made of its own: it runs up to `count` copies of them, so up
   * to `count` items are in flight at once, and gives each on as it's ready,
   * so not in the source's order. An operator that remembers the items
   * before, such as `take`, `batch` or an `index`, remembers those of its own
   * copy.
   */
  parallel: startableWithSignal(parallel) as IYieldedParallel,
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
