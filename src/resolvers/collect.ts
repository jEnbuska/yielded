// The resolvers that gather the items into a collection.
import { asCount, assertIsCallback } from "../operators/utils.ts";

export async function toArray<T>(pipeline: AsyncIterable<T>): Promise<T[]> {
  const items: T[] = [];
  for await (const next of pipeline) items.push(next);
  return items;
}

export async function toSet<T>(pipeline: AsyncIterable<T>): Promise<Set<T>> {
  const items = new Set<T>();
  for await (const next of pipeline) items.add(next);
  return items;
}

export async function toReversed<T>(pipeline: AsyncIterable<T>): Promise<T[]> {
  return (await toArray(pipeline)).reverse();
}

/** Sorts once every item is read, as `Array.prototype.sort` does. */
export async function toSorted<T>(
  pipeline: AsyncIterable<T>,
  compare?: (previous: T, next: T) => number,
): Promise<T[]> {
  if (compare !== undefined) assertIsCallback("toSorted", "compare", compare); // before anything is read, as `Array.prototype.toSorted` checks it first
  return (await toArray(pipeline)).sort(compare);
}

const byString = (previous: unknown, next: unknown) => {
  const [a, b] = [String(previous), String(next)];
  return a < b ? -1 : a > b ? 1 : 0;
};

/**
 * Keeps the items sorted as they arrive, placing each with a binary search.
 * The result is `toSorted`'s for a consistent `compare`, and an item goes
 * after the ones it's equal to.
 */
export async function toSortedIncrementally<T>(
  pipeline: AsyncIterable<T>,
  compare: (previous: T, next: T) => number = byString,
): Promise<T[]> {
  assertIsCallback("toSortedIncrementally", "compare", compare);
  const items: T[] = [];
  for await (const next of pipeline) {
    let low = 0;
    let high = items.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (compare(items[middle] as T, next) <= 0) low = middle + 1;
      else high = middle;
    }
    items.splice(low, 0, next);
  }
  return items;
}

/** The last `count` items, holding no more than `count` at a time. */
export async function toLast<T>(
  pipeline: AsyncIterable<T>,
  count: number,
): Promise<T[]> {
  const size = asCount("toLast", count);
  const items: T[] = [];
  let start = 0;
  for await (const next of pipeline) {
    if (size === 0) continue;
    if (items.length < size) items.push(next);
    else {
      items[start] = next;
      start = (start + 1) % size;
    }
  }
  return items.slice(start).concat(items.slice(0, start));
}
