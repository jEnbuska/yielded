// The resolvers that gather the items into a collection.
import { toCount } from "../utils/count.ts";
import { END, type IYieldedResolver } from "../runner/protocol.ts";

export function* toArray<T>(): IYieldedResolver<T, T[]> {
  const items: T[] = [];
  for (let next = yield; next !== END; next = yield) items.push(next);
  return items;
}

export function* toSet<T>(): IYieldedResolver<T, Set<T>> {
  const items = new Set<T>();
  for (let next = yield; next !== END; next = yield) items.add(next);
  return items;
}

export function* toReversed<T>(): IYieldedResolver<T, T[]> {
  return (yield* toArray<T>()).reverse();
}

/** Sorts once every item is read, as `Array.prototype.sort` does. */
export function* toSorted<T>(
  compare?: (previous: T, next: T) => number,
): IYieldedResolver<T, T[]> {
  return (yield* toArray<T>()).sort(compare);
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
export function* toSortedIncrementally<T>(
  compare: (previous: T, next: T) => number = byString,
): IYieldedResolver<T, T[]> {
  const items: T[] = [];
  for (let next = yield; next !== END; next = yield) {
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
export function* toLast<T>(count: number): IYieldedResolver<T, T[]> {
  const size = toCount("toLast", count);
  const items: T[] = [];
  let start = 0;
  for (let next = yield; next !== END; next = yield) {
    if (size === 0) continue;
    if (items.length < size) items.push(next);
    else {
      items[start] = next;
      start = (start + 1) % size;
    }
  }
  return items.slice(start).concat(items.slice(0, start));
}
