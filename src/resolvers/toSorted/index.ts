import type { IYieldedFlow } from "../../flows/types.ts";
import type { IYieldedAsyncGenerator } from "../../flows/async/generatorTypes.ts";
import type { IYieldedSyncGenerator } from "../../flows/sync/generatorTypes.ts";
import { type IParallelResolverSubConfig } from "../../flows/parallel/ParallelGeneratorResolver.ts";
import type { IResolverReturn } from "../types.ts";

export interface IYieldedToSorted<T, TFlow extends IYieldedFlow> {
  /**
   * Returns the items produced by the generator in sorted order as a new
   * array, like
   * {@link https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/toSorted Array.prototype.toSorted}.
   *
   * The generator is fully consumed first, then its items are sorted once,
   * with `Array.prototype.sort`: O(n log n) comparisons, and stable. As with
   * `Array.prototype.toSorted`, items are compared as strings when no
   * `compare` is given, and `undefined` items always come last and are never
   * passed to `compare`.
   *
   * `compare` follows the contract of `Array.prototype.sort` and must return
   * a number, in every flow:
   * - a negative number if `previous` should come before `next`
   * - a positive number if `previous` should come after `next`
   * - `0` to keep their relative order
   *
   * To sort by a value that has to be awaited, await it in a `map` first,
   * then sort with a `compare` that returns a number. Or use
   * `toSortedIncrementally`, whose `compare` may return a Promise: it exists
   * only in the async and parallel flows, not in the sync flow.
   *
   * @example
   * ```ts
   * Yielded.from([3, 1, 2])
   *   .toSorted((a, b) => a - b) satisfies number[] // [1, 2, 3]
   * ```
   * ```ts
   * Yielded.from(["b", undefined, "a"])
   *   .toSorted() satisfies (string | undefined)[] // ["a", "b", undefined]
   * ```
   * */
  toSorted(
    compare?: (previous: T, next: T) => number,
  ): IResolverReturn<T[], TFlow>;
}

export function toSortedSync<T>(
  generator: IYieldedSyncGenerator<T>,
  compareFn?: (a: T, b: T) => number,
): T[] {
  return generator.toArray().sort(compareFn);
}

export async function toSortedAsync<T>(
  generator: IYieldedAsyncGenerator<T>,
  compareFn?: (a: T, b: T) => number,
): Promise<T[]> {
  const arr: T[] = [];
  for await (const next of generator) {
    arr.push(next);
  }
  return arr.sort(compareFn);
}

export function toSortedParallel<T>(
  compareFn?: (a: T, b: T) => number,
): IParallelResolverSubConfig<T, T[]> {
  const arr: T[] = [];
  return {
    name: "toSorted",
    onNext(value) {
      arr.push(value);
    },
    onDone(resolve) {
      resolve(arr.sort(compareFn));
    },
  };
}
