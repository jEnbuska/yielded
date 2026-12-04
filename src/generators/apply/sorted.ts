import type { INextYielded, IYieldedFlow } from "../../general/types.ts";
import { toArrayAsync } from "../../resolvers/apply/toArray.ts";
import { toSortedSync } from "../../resolvers/apply/toSorted.ts";
import type { IYieldedAsyncGenerator } from "../async/types.ts";
import type { IYieldedSignalHolder } from "../source.ts";
import type { IYieldedSyncGenerator } from "../sync/types.ts";

export interface IYieldedSorted<
  T,
  TFlow extends Exclude<IYieldedFlow, "parallel">,
> {
  /**
   * Sorts the items produced by the generator, then yields them one by one to
   * the next operation in the pipeline in sorted order.
   *
   * The operator **buffers all items internally**. **No items are yielded
   * downstream until the upstream generator is fully consumed**; then they
   * are sorted once, with `Array.prototype.sort`: O(n log n) comparisons, and
   * stable. As with `Array.prototype.toSorted`, items are compared as strings
   * when no `compareFn` is given, and `undefined` items always come last and
   * are never passed to `compareFn`.
   *
   * `compareFn` must return a number, in every flow. To sort by a value that
   * has to be awaited, await it in a `map` first, then sort with a
   * `compareFn` that returns a number.
   *
   * @example
   * ```ts
   * Yielded.from([3, 2, 1, 4, 5])
   *   .sorted((a, b) => a - b)
   *   .toArray() satisfies number[] // [1, 2, 3, 4, 5]
   * ```
   * ```ts
   * Yielded.from(['banana', 'apple', 'cherry'])
   *   .sorted((a, b) => a.localeCompare(b))
   *   .toArray() satisfies string[] // ['apple', 'banana', 'cherry']
   * ```
   */
  sorted(compareFn?: (a: T, b: T) => number): INextYielded<T, TFlow>;
}

export function* sortedSync<T>(
  generator: IYieldedSyncGenerator<T>,
  compareFn?: (a: T, b: T) => number,
): IYieldedSyncGenerator<T> {
  yield* toSortedSync(generator, compareFn);
}

export async function* sortedAsync<T = never>(
  generator: IYieldedAsyncGenerator<T>,
  compareFn: ((a: T, b: T) => number) | undefined,
  pipeline: IYieldedSignalHolder | undefined,
): IYieldedAsyncGenerator<T> {
  const items = await toArrayAsync(generator);
  // The source ends once the signal aborts: don't sort what it read before.
  if (pipeline?.signal?.aborted) return;
  yield* items.sort(compareFn);
}
