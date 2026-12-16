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
  unexpectedMessage,
  type IAnyOperator,
  type ICreateOperator,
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

/** Never aborted, so the loop checks a signal whether or not one was given. */
const defaultSignal = new AbortController().signal;

type IResult = IteratorResult<unknown, undefined>;
const finished = { done: true, value: undefined } as const;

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
  const signal = options?.signal === undefined ? defaultSignal : options.signal;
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
 * The loop in `read` starts at the last operator and does what its message
 * says, so it pulls, and one that wants nothing, such as `take(0)`, never
 * reaches the source:
 *
 * - READ: go back to the operator before it. Before the first is the source;
 * - WRITE: go on to the next operator with the item, and out after the last;
 * - TAP: give it its data back;
 * - RESOLVE: await its data, and give it what that resolves to;
 * - nothing more: close what is before it, and tell the next one.
 */
function run(source: unknown, ...rest: unknown[]): unknown {
  const { operators, signal } = split(rest);
  if (operators.length === 0) operators.push(() => map((item) => item));
  const generators: IAnyOperator[] = [];
  /** The message each generator gave last, or `undefined` if it has to go on. */
  const results: IOperatorResult[] = [];
  try {
    for (const operator of operators) {
      const generator = operator();
      generators.push(generator);
      // The first message. One that refuses its arguments throws here.
      results.push(generator.next());
    }
  } catch (error) {
    // A source that is an iterator is open already.
    if (isIterator(source)) {
      new Promise((settle) => settle(source.return?.())).catch(ignoreError);
    }
    throw error;
  }
  const last = generators.length - 1;

  // A Promise's source is opened at the first read, once it has resolved.
  let iterator = isPromisedSource(source) ? undefined : open(source);
  // A source that has ended or thrown is finished, and isn't closed again.
  let isSourceOpen = true;
  const closeSource = async () => {
    if (!isSourceOpen) return;
    isSourceOpen = false;
    await iterator?.return?.();
  };
  /** Closes what operator `index` reads from, the nearest first. */
  const closeBefore = async (index: number) => {
    for (let at = index - 1; at >= 0; at--) {
      results[at] = finished;
      close(generators[at]!);
    }
    await closeSource();
  };

  const read = async (): Promise<IResult> => {
    let index = last;
    while (true) {
      if (signal.aborted) throw signal.reason;
      const { value: message } = (results[index] ??= generators[index]!.next());
      if (!message) {
        await closeBefore(index);
        if (index === last) return finished;
        index++;
        results[index] = generators[index]!.return();
        continue;
      }
      switch (message.type) {
        case "READ": {
          if (index > 0) {
            index--;
            break;
          }
          isSourceOpen = false;
          iterator ??= open(await source);
          const item = await iterator.next();
          isSourceOpen = !item.done;
          if (signal.aborted) throw signal.reason;
          results[0] = item.done
            ? generators[0]!.return()
            : generators[0]!.next(item.value);
          break;
        }
        case "WRITE":
          results[index] = undefined;
          if (index === last) return { done: false, value: message.data };
          index++;
          results[index] = generators[index]!.next(message.data);
          break;
        case "TAP":
          results[index] = generators[index]!.next(message.data);
          break;
        case "RESOLVE": {
          const data: unknown = await message.data;
          if (signal.aborted) throw signal.reason;
          results[index] = generators[index]!.next(data);
          break;
        }
        default:
          throw unexpectedMessage(message);
      }
    }
  };

  // One call runs at a time, in the order they were made: the loop is in
  // the middle of an operator while it awaits.
  let running: Promise<unknown> = Promise.resolve();
  const inTurn = (call: () => Promise<IResult>) => {
    const result = running.then(call);
    running = result.catch(ignoreError);
    return result;
  };
  return createResult({
    next: () =>
      inTurn(async () => {
        try {
          return await read();
        } catch (error) {
          results.fill(finished);
          for (const generator of generators.toReversed())
            fail(generator, error);
          await closeSource().catch(ignoreError);
          throw error;
        }
      }),
    return: () =>
      inTurn(async () => {
        await closeBefore(generators.length);
        return finished;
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
  () =>
    operator(...args);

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
  resolve: startable(resolve),
  /**
   * One operator made of its own: it runs up to `count` copies of them, so up
   * to `count` items are in flight at once, and gives each on as it's ready,
   * so not in the source's order. An operator that remembers the items
   * before, such as `take`, `batch` or an `index`, remembers those of its own
   * copy.
   */
  parallel: startable(parallel) as IYieldedParallel,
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
