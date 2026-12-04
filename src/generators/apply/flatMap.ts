import type {
  IMaybeAsync,
  IMaybeAwaited,
  INextYielded,
  IYieldedFlow,
  IYieldedIterableSource,
} from "../../general/types.ts";
import type { IYieldedAsyncGenerator } from "../async/types.ts";
import type { IYieldedSignalHolder } from "../source.ts";
import { untilAbortedAsync } from "./utils/untilAborted.ts";
import type { IParallelGeneratorSubConfig } from "../parallel/types.ts";
import type { ICallbackReturn } from "../types.ts";
import {
  asyncIterableProviderToAsyncIterable,
  isAsyncIterableProvider,
} from "./utils/iteration.ts";

/**
 * What flatMap's mapper may return in the given flow: an iterable or an
 * iterator, and in the async and parallel flows also an async one. A string
 * is an iterable, but the native Iterator.prototype.flatMap rejects it, so
 * this type does too: a string has `charAt`, and no other accepted value
 * does.
 */
export type IFlatMapSource<
  T,
  TFlow extends IYieldedFlow,
> = IYieldedIterableSource<T, TFlow> & { readonly charAt?: never };

export interface IYieldedFlatMap<T, TFlow extends IYieldedFlow> {
  /**
   * See {@link https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Iterator/flatMap}
   *
   * Maps each item produced by the generator to an iterable or iterator with
   * the provided mapper, and yields that iterable's items to the next
   * operation, flattening it one level.
   *
   * It follows the native `Iterator.prototype.flatMap`: the mapper must
   * return an iterable (an array, a `Set`, a generator, ...) or an iterator.
   * Any other value, a string included, is a type error, and throws a
   * `TypeError` at runtime. To yield a single value, use `map`, or return it
   * in an array.
   *
   * In the async and parallel flows, the mapper may also return an async
   * iterable or async iterator, or a Promise of any of these, and the items'
   * Promises are awaited. The sync flow yields the items as they are.
   *
   * In the parallel flow, the items of different inner iterables may
   * interleave, even when they're all ready, instead of coming one inner
   * iterable after the other. `parallel(1)` keeps the order of the sync and
   * async flows.
   *
   * @example
   * ```ts
   * Yielded.from([1, 2, 3])
   *   .flatMap(n => [n, n * 2])
   *   .toArray() satisfies number[] // [1, 2, 2, 4, 3, 6]
   * ```
   * @example
   * ```ts
   * Yielded.from([1, 2, 3])
   *   .flatMap(n => n % 2 ? new Set([n, n * 10]) : [])
   *   .toArray() satisfies number[] // [1, 10, 3, 30]
   * ```
   * @example
   * ```ts
   * await Yielded.from([1, 2])
   *   .awaited()
   *   .flatMap(async n => [n, await Promise.resolve(n * 10)])
   *   .toArray() satisfies number[] // [1, 10, 2, 20]
   * ```
   */
  flatMap<TOut>(
    mapper: (
      next: T,
      index: number,
    ) => ICallbackReturn<IFlatMapSource<TOut, TFlow>, TFlow>,
  ): INextYielded<IMaybeAwaited<TOut, TFlow>, TFlow>;
}

// The async and parallel flows' counterpart of the check the native
// Iterator.prototype.flatMap does on the mapper's result.
function assertFlattenable<T>(
  value: unknown,
): asserts value is IYieldedIterableSource<T, "async"> {
  if (isAsyncIterableProvider<T>(value)) return;
  const kind = value === null ? "null" : typeof value;
  throw new TypeError(
    `flatMap's mapper must return an iterable or an iterator, but returned ${kind}`,
  );
}

export async function* flatMapAsync<T, TOut>(
  pipeline: IYieldedSignalHolder | undefined,
  generator: IYieldedAsyncGenerator<T>,
  callback: (
    next: T,
    index: number,
  ) => IMaybeAsync<IFlatMapSource<TOut, "async">>,
): IYieldedAsyncGenerator<TOut> {
  // Read when it runs: awaited() or parallel() may give it after this step.
  const signal = pipeline?.signal;
  let index = 0;
  for await (const next of untilAbortedAsync(generator, signal)) {
    const out = await callback(next, index++);
    assertFlattenable<TOut>(out);
    const inner = asyncIterableProviderToAsyncIterable<TOut>(out);
    for await (const item of untilAbortedAsync(inner, signal)) {
      yield item;
    }
  }
}

export function flatMapParallel<T, TOut>(
  pipeline: IYieldedSignalHolder | undefined,
  callback: (
    next: T,
    index: number,
  ) => IMaybeAsync<IFlatMapSource<TOut, "parallel">>,
): IParallelGeneratorSubConfig<T, Awaited<TOut>> {
  let index = 0;
  return {
    name: "flatMap",
    async *onNext(next) {
      const value = await callback(next, index++);
      // The mapper was in progress when the signal aborted: don't read what
      // it returned. ParallelGenerator checks between the inner items.
      if (pipeline?.signal?.aborted) return;
      assertFlattenable<TOut>(value);
      for await (const item of asyncIterableProviderToAsyncIterable<TOut>(
        value,
      )) {
        yield item;
      }
    },
  };
}
