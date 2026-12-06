import type { IMaybeAsync } from "../../flows/types.ts";
import type { IYieldedAsyncGenerator } from "../../flows/async/generatorTypes.ts";
import type { PipelineSignal } from "../../pipeline/PipelineSignal.ts";
import { type IParallelResolverSubConfig } from "../../flows/parallel/ParallelGeneratorResolver.ts";

export interface IYieldedToSortedIncrementally<T> {
  /**
   * Returns the items produced by the generator in sorted order as a new
   * array, inserting each item into the sorted result **as soon as it's
   * read**. Each insertion takes O(log n) comparisons, awaited one at a
   * time. The sort is stable.
   *
   * Each item is inserted before the next one is read, so a `compare` that
   * throws or rejects stops reading, closes the source, and is the error the
   * returned Promise rejects with. `compare` isn't called again after that,
   * or once the pipeline's signal aborts.
   * With `parallel(n)` and `n` of 2 or more, the next items are read while
   * one is being inserted; they're inserted one at a time, in the order they
   * resolve.
   *
   * `compare` follows the contract of `Array.prototype.sort`, and may return
   * the number or a Promise of it, unlike `toSorted`'s. Without `compare`,
   * items are compared as strings.
   * As with `Array.prototype.toSorted`, `undefined` items always come last
   * and are never passed to `compare`.
   *
   * @example
   * ```ts
   * await Yielded.from([3, 1, 2])
   *   .awaited()
   *   .toSortedIncrementally(async (a, b) => a - b) satisfies Promise<number[]> // [1, 2, 3]
   * ```
   */
  toSortedIncrementally(
    compare?: (previous: T, next: T) => IMaybeAsync<number>,
  ): Promise<T[]>;
}

type ICompare<T> = (a: T, b: T) => IMaybeAsync<number>;

/**
 * How many items a chunk holds before it's split in two. It doesn't change
 * how many comparisons an insertion takes. Measured up to 10 million items
 * with an async comparator, 256 was the fastest or close to it at every
 * size, and about 20% faster than 1,024 (#229).
 */
const MAX_CHUNK_SIZE = 256;

/**
 * A sorted list that takes one item at a time. The items sit in sorted
 * chunks of at most `MAX_CHUNK_SIZE` items, so an insertion takes O(log n)
 * comparisons and moves at most one chunk, instead of half of one big array.
 * Once `signal` aborts, an insertion throws its reason instead of starting
 * another comparison (#253).
 */
function createSortedList<T>(compareFn: ICompare<T>, signal: PipelineSignal) {
  const compare: ICompare<T> = (a, b) => {
    signal.throwIfAborted();
    return compareFn(a, b);
  };
  const chunks: T[][] = [[]];
  let undefinedCount = 0;
  return {
    async insert(item: T) {
      if (item === undefined) {
        undefinedCount++;
        return;
      }
      // The first chunk whose last item comes after `item`, or the last one
      const index = await upperBound(chunks.length - 1, (i) =>
        compare(item, chunks[i]!.at(-1)!),
      );
      const chunk = chunks[index]!;
      const position = await upperBound(chunk.length, (i) =>
        compare(item, chunk[i]!),
      );
      chunk.splice(position, 0, item);
      if (chunk.length > MAX_CHUNK_SIZE) {
        chunks.splice(index + 1, 0, chunk.splice(MAX_CHUNK_SIZE / 2));
      }
    },
    toArray(): T[] {
      const arr: T[] = chunks.flat();
      for (let i = 0; i < undefinedCount; i++) arr.push(undefined as T);
      return arr;
    },
  };
}

/**
 * The first index below `length` whose item comes after the one being
 * inserted (`compareAt(index) < 0`), or `length`. Equal items go after the
 * ones already there, which keeps the sort stable.
 */
async function upperBound(
  length: number,
  compareAt: (index: number) => IMaybeAsync<number>,
): Promise<number> {
  let low = 0;
  let high = length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((await compareAt(middle)) < 0) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }
  return low;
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
  signal: PipelineSignal,
  compareFn: ICompare<T> = defaultCompare,
): Promise<T[]> {
  const sorted = createSortedList(compareFn, signal);
  for await (const next of generator) {
    await sorted.insert(next);
  }
  return sorted.toArray();
}

export function toSortedIncrementallyParallel<T>(
  signal: PipelineSignal,
  compareFn: ICompare<T> = defaultCompare,
): IParallelResolverSubConfig<T, T[]> {
  const sorted = createSortedList(compareFn, signal);
  // One insertion at a time, in the order the items resolve. Once one
  // rejects, or the signal aborts, the chain skips the rest, so `compare`
  // isn't called again.
  let inserted = Promise.resolve();
  return {
    name: "toSortedIncrementally",
    onNext(value: T) {
      inserted = inserted.then(() => sorted.insert(value));
      return inserted;
    },
    onDone(resolve) {
      resolve(sorted.toArray());
    },
  };
}
