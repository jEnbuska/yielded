/**
 * Keeps the last `count` items pushed to it, in a ring buffer, and gives them
 * back as an array in the order they were pushed. Used by `takeLast` in every
 * flow.
 *
 * Unlike `push` followed by `shift()`, it never moves the items it keeps: once
 * it holds `count` items, each new one overwrites the oldest. `shift()` copies
 * the whole array on each call once it is large, so it got slow as `count`
 * grew.
 *
 * The array only grows as items are pushed, so `count` may be `Infinity`.
 *
 * `count` keeps the meaning `push` and `shift()` gave it:
 * - `count <= 0` keeps nothing.
 * - `NaN` keeps every item, as `acc.length > NaN` was never true. The public
 *   methods reject `NaN` before it gets here (`toCount`).
 */
export class LastItems<T> {
  readonly #count: number;
  readonly #items: T[] = [];
  /** Where the oldest item is, once the buffer is full. */
  #start = 0;

  constructor(count: number) {
    this.#count = count;
  }

  push(item: T): void {
    const count = this.#count;
    if (count <= 0) return;
    const items = this.#items;
    // Written as `!(>=)` so that a NaN count always pushes.
    if (!(items.length >= count)) {
      items.push(item);
      return;
    }
    items[this.#start] = item;
    this.#start = this.#start + 1 === count ? 0 : this.#start + 1;
  }

  /**
   * The items kept, oldest first. Call it once, after the last `push`: the
   * array it returns may be the buffer itself.
   */
  toArray(): T[] {
    const items = this.#items;
    const start = this.#start;
    return start === 0
      ? items
      : items.slice(start).concat(items.slice(0, start));
  }
}
