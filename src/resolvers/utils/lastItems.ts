/** Keeps the last items pushed to it, and gives them back in order. */
interface ILastItems<T> {
  push(item: T): void;
  /** The items kept, oldest first, as a new array. */
  toArray(): T[];
}

const keepsNothing: ILastItems<never> = {
  push() {},
  toArray: () => [],
};

/**
 * Keeps the last `count` items pushed to it in a ring buffer, for `toLast`
 * in every flow.
 *
 * Once it holds `count` items, each new one overwrites the oldest in place.
 * `push` followed by `shift()` copied the whole array on every item once it
 * was full, which took seconds for a `count` of 100,000. The items are put
 * in order once, by `toArray`.
 *
 * The array grows only as items are pushed, so `count` may be `Infinity`. A
 * `count` of `0` or less keeps nothing, and so does `NaN`, which `toCount`
 * rejects before it gets here.
 */
export function lastItems<T>(count: number): ILastItems<T> {
  if (!(count > 0)) return keepsNothing;
  const items: T[] = [];
  /** Where the oldest item is, once the buffer is full. */
  let start = 0;
  return {
    push(item) {
      if (items.length < count) {
        items.push(item);
        return;
      }
      items[start] = item;
      start = (start + 1) % count;
    },
    toArray: () => items.slice(start).concat(items.slice(0, start)),
  };
}
