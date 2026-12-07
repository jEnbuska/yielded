import type {
  IMaybeAsync,
  IMaybeAwaited,
  IYieldedOf,
  IYieldedFlow,
  IYieldedIterableSource,
  ICallbackResult,
} from "../../flows/types.ts";
import type { IPipelineSignal } from "../../pipeline/PipelineSignal.ts";
import { untilAbortedAsync } from "../utils/untilAbortedAsync.ts";
import {
  asyncIterableProviderToAsyncIterable,
  isAsyncIterableProvider,
} from "../utils/iteration.ts";
import type { IParallelGeneratorSubConfig } from "../../flows/parallel/ParallelGenerator.ts";
import { closesInputAsync } from "../utils/closesInput.ts";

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
    ) => ICallbackResult<IFlatMapSource<TOut, TFlow>, TFlow>,
  ): IYieldedOf<IMaybeAwaited<TOut, TFlow>, TFlow>;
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

// What the async and parallel flows read for an item: the mapper's result,
// checked as the native flatMap checks it, and read until the pipeline's
// signal aborts. Like the native flatMap, it doesn't close an inner iterator
// whose next() threw (#399), also where Node 24's `for await` over a sync
// iterable would.
function readInner<TOut>(
  value: unknown,
  signal: IPipelineSignal,
): AsyncIterable<TOut> | Iterable<TOut> {
  assertFlattenable<TOut>(value);
  return untilAbortedAsync(
    asyncIterableProviderToAsyncIterable<TOut>(value),
    signal,
  );
}

export const flatMapAsync = closesInputAsync(async function* <T, TOut>(
  generator: AsyncIterable<T>,
  signal: IPipelineSignal,
  callback: (
    next: T,
    index: number,
  ) => IMaybeAsync<IFlatMapSource<TOut, "async">>,
): AsyncGenerator<TOut, void, void> {
  let index = 0;
  for await (const next of untilAbortedAsync(generator, signal)) {
    const out = await callback(next, index++);
    for await (const item of readInner<TOut>(out, signal)) {
      yield item;
    }
  }
});

export function flatMapParallel<T, TOut>(
  signal: IPipelineSignal,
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
      // it returned.
      if (signal.aborted) return;
      for await (const item of readInner<TOut>(value, signal)) {
        yield item;
      }
    },
  };
}
