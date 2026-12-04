import { throttle } from "../../general/utils/parallel.ts";
import type { IYieldedAsyncGenerator } from "../../generators/async/types.ts";
import { type IParallelResolverSubConfig } from "../parallel/ParallelGeneratorResolver.ts";

export interface IYieldedToSortedIncrementally<T> {
  /**
   * Returns the items produced by the generator in sorted order as a new
   * array, inserting each item into the sorted result **as it arrives**,
   * with an async `compare`.
   *
   * The comparisons run while the source is still being read, so a slow
   * `compare` overlaps with waiting for the source, and a `compare` that
   * throws or rejects stops reading and closes the source. Each insertion
   * takes O(log n) comparisons, awaited one at a time. The sort is stable.
   *
   * `compare` follows the contract of `Array.prototype.sort`, but returns a
   * Promise of the number. Without `compare`, items are compared as strings.
   * As with `Array.prototype.toSorted`, `undefined` items always come last
   * and are never passed to `compare`.
   *
   * In the parallel flow, items are inserted in the order they resolve, one
   * at a time.
   *
   * @example
   * ```ts
   * await Yielded.from([3, 1, 2])
   *   .awaited()
   *   .toSortedIncrementally(async (a, b) => a - b) satisfies Promise<number[]> // [1, 2, 3]
   * ```
   */
  toSortedIncrementally(
    compare?: (previous: T, next: T) => Promise<number>,
  ): Promise<T[]>;
}

/** How many items a chunk of `SortedChunks` holds before it's split. */
const MAX_CHUNK_SIZE = 1024;

/**
 * A sorted list that takes one item at a time: the items sit in sorted
 * chunks of at most `MAX_CHUNK_SIZE` items, so an insertion takes O(log n)
 * comparisons and moves at most one chunk, instead of half of one big array.
 * Equal items go after the ones already there, so the sort is stable.
 */
class SortedChunks<T> {
  readonly #chunks: T[][] = [];

  readonly #compare: (a: T, b: T) => Promise<number> | number;

  #undefinedCount = 0;

  constructor(compare: (a: T, b: T) => Promise<number> | number) {
    this.#compare = compare;
  }

  async insert(item: T): Promise<void> {
    if (item === undefined) {
      this.#undefinedCount++;
      return;
    }
    const chunks = this.#chunks;
    if (!chunks.length) {
      chunks.push([item]);
      return;
    }
    // The first chunk whose last item comes after `item`, or the last chunk
    let low = 0;
    let high = chunks.length - 1;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if ((await this.#compare(item, chunks[middle]!.at(-1)!)) < 0) {
        high = middle;
      } else {
        low = middle + 1;
      }
    }
    const chunkIndex = low;
    const chunk = chunks[chunkIndex]!;
    // The first item in the chunk that comes after `item`
    low = 0;
    high = chunk.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if ((await this.#compare(item, chunk[middle]!)) < 0) {
        high = middle;
      } else {
        low = middle + 1;
      }
    }
    chunk.splice(low, 0, item);
    if (chunk.length > MAX_CHUNK_SIZE) {
      chunks.splice(chunkIndex + 1, 0, chunk.splice(MAX_CHUNK_SIZE / 2));
    }
  }

  toArray(): T[] {
    const arr = this.#chunks.flat();
    for (let i = 0; i < this.#undefinedCount; i++) arr.push(undefined as T);
    return arr;
  }
}

/** The order of `Array.prototype.sort` without a comparator. */
function defaultCompare(a: unknown, b: unknown): number {
  const sa = String(a);
  const sb = String(b);
  if (sa < sb) return -1;
  if (sa > sb) return 1;
  return 0;
}

export async function toSortedIncrementallyAsync<T>(
  generator: IYieldedAsyncGenerator<T>,
  compareFn: (a: T, b: T) => Promise<number> | number = defaultCompare,
): Promise<T[]> {
  const sorted = new SortedChunks(compareFn);
  for await (const next of generator) {
    await sorted.insert(next);
  }
  return sorted.toArray();
}

export function toSortedIncrementallyParallel<T>(
  compareFn: (a: T, b: T) => Promise<number> | number = defaultCompare,
): IParallelResolverSubConfig<T, T[]> {
  const sorted = new SortedChunks(compareFn);
  return {
    name: "toSortedIncrementally",
    onNext: throttle(1, (value: T) => sorted.insert(value)),
    onDone(resolve) {
      resolve(sorted.toArray());
    },
  };
}
