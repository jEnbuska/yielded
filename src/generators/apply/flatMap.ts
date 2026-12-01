import type {
  IMaybeAsync,
  IMaybeAwaited,
  INextYielded,
  IYieldedFlow,
  IYieldedIterableSource,
} from "../../general/types.ts";
import type { IYieldedAsyncGenerator } from "../async/types.ts";
import type { IParallelGeneratorSubConfig } from "../parallel/types.ts";
import type { ICallbackReturn } from "../types.ts";
import {
  asyncIterableProviderToAsyncIterable,
  isAsyncIterableProvider,
} from "./utils/iteration.ts";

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
   * Any other value, a string included, throws a `TypeError`. To yield a
   * single value, use `map`, or return it in an array.
   *
   * In the async and parallel flows, the mapper may also return an async
   * iterable or async iterator, or a Promise of any of these, and the items'
   * Promises are awaited.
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
    ) => ICallbackReturn<IYieldedIterableSource<TOut, TFlow>, TFlow>,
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
  generator: IYieldedAsyncGenerator<T>,
  callback: (
    next: T,
    index: number,
  ) => IMaybeAsync<IYieldedIterableSource<TOut, "async">>,
): IYieldedAsyncGenerator<TOut> {
  let index = 0;
  for await (const next of generator) {
    const out = await callback(next, index++);
    assertFlattenable<TOut>(out);
    for await (const item of asyncIterableProviderToAsyncIterable<TOut>(out)) {
      yield item;
    }
  }
}

export function flatMapParallel<T, TOut>(
  callback: (
    next: T,
    index: number,
  ) => IMaybeAsync<IYieldedIterableSource<TOut, "parallel">>,
): IParallelGeneratorSubConfig<T, Awaited<TOut>> {
  let index = 0;
  return {
    name: "flatMap",
    async *onNext(next) {
      const value = await callback(next, index++);
      assertFlattenable<TOut>(value);
      for await (const item of asyncIterableProviderToAsyncIterable<TOut>(
        value,
      )) {
        yield item;
      }
    },
  };
}
