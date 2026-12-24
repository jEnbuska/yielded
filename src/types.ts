// The public types of what `Yielded(…)` takes and returns.

/**
 * Which items may overtake which, when several are in work at once. It goes
 * with the count, as `concurrent: [3, "unordered"]`. A step is an operator:
 *
 * - `"many-per-step"`, the default: none can, though several can be in the
 *   same operator at once. It gives what one item at a time gives;
 * - `"one-per-step"`: none can, because each operator has one item at a time,
 *   as on an assembly line;
 * - `"unordered"`: any can, and they come out as they're ready. `batch` and
 *   `takeWhile` work on the items in the order they get to them.
 */
export type IYieldedOrder = (typeof YIELDED_ORDERS)[number];
export const YIELDED_ORDERS = [
  "many-per-step",
  "one-per-step",
  "unordered",
] as const;
/**
 * How many items are in work at once: an integer from 1 to 50. Or that count
 * with an order, `[count, order]`, which says which of them may overtake which.
 * A count of 1 is one item at a time, whatever the order.
 */
export type IYieldedConcurrent =
  | number
  | readonly [count: number, order: IYieldedOrder]
  | [count: number, order: undefined]
  | [count: number];

/**
 * The options of a pipeline: the last argument of `Yielded(…)`.
 *
 * @example
 * ```ts
 * const controller = new AbortController();
 * const load = (url: string) => fetch(url, { signal: controller.signal });
 *
 * Yielded(urls, Yielded.map(load), {
 *   concurrent: [4, "unordered"],
 *   signal: controller.signal,
 * });
 * ```
 */
export type IYieldedOptions = {
  /**
   * How many items are in work at once: an integer from 1, the default, to
   * 50. With an order, `[count, order]`, it also says which items may
   * overtake which: `"many-per-step"` (the default), `"one-per-step"` or
   * `"unordered"`.
   *
   * The pipeline never has more than that many callbacks running at once,
   * and reads the source up to that many items ahead. A callback that fails
   * rejects the pipeline even when one item at a time would have had enough
   * before reaching its item.
   */
  concurrent?: IYieldedConcurrent;
  /**
   * Aborting it stops the pipeline: it rejects with the signal's `reason` at
   * once and closes its source, and no callback is called after that. A
   * callback that is running isn't stopped: give it the same signal.
   */
  signal?: AbortSignal;
};

type ISyncSource<T = unknown> =
  | Iterable<T, unknown, unknown>
  | Iterator<T, unknown, unknown>;
type IAsyncSource<T = unknown> = AsyncIterable<T, unknown, unknown>;

/**
 * What `Yielded(source, …)` reads: an iterable, an iterator or an async
 * iterable. A `Promise` of one is not a source: `await` it first.
 */
export type IYieldedSource = ISyncSource | IAsyncSource;

/** The items a source gives. One that is a `Promise` is awaited. */
export type ISourceItem<TSource extends IYieldedSource> =
  TSource extends ISyncSource<infer T>
    ? Awaited<T>
    : TSource extends IAsyncSource<infer T>
      ? Awaited<T>
      : never;

/**
 * What a resolver's callback may return: anything but a `Promise`, which
 * would not be awaited. Do the async work in an operator first.
 */
type INotPromise<T> = T extends PromiseLike<unknown> ? never : T;

/**
 * A pipeline: what `Yielded(…)` returns. Its resolvers each read it and give
 * a `Promise` of their result, and it is its own async iterator, so
 * `for await…of` reads it too.
 *
 * A resolver's callback is sync: a `Promise` it returns is not awaited, and
 * the types refuse one. Do the async work in an operator first. A resolver
 * that is given a wrong argument rejects before anything is read.
 *
 * A pipeline is read once: a second resolver, or a second `for await` loop,
 * rejects with a `TypeError`. To read the source again, call `Yielded(…)`
 * again.
 */
export interface IYieldedPipeline<T> {
  /**
   * Every item, in an array.
   *
   * @example
   * ```ts
   * await Yielded([1, 2, 3], Yielded.map((n) => n * 2)).toArray();
   * // => [2, 4, 6]
   * ```
   */
  toArray(): Promise<T[]>;
  /**
   * Every distinct item, in a `Set`, in the order they first came.
   *
   * @example
   * ```ts
   * await Yielded([1, 2, 1]).toSet();
   * // => Set {1, 2}
   * ```
   */
  toSet(): Promise<Set<T>>;
  /**
   * Every item, sorted once all are read, as `Array.prototype.sort` sorts:
   * as strings without `compare`.
   *
   * @param compare Negative when `previous` goes first, positive when `next`
   *   does, and 0 to keep their order.
   * @example
   * ```ts
   * await Yielded([10, 9, 1]).toSorted((a, b) => a - b);
   * // => [1, 9, 10]
   * ```
   */
  toSorted(compare?: (previous: T, next: T) => number): Promise<T[]>;
  /**
   * Every item, kept sorted as each arrives: `toSorted`'s result for a
   * consistent `compare`, with equal items in the order they came. Each item
   * is placed with a binary search, so `compare` is called less often when
   * the items come nearly sorted.
   *
   * @param compare As for `toSorted`. Without it the items are compared as
   *   strings.
   * @example
   * ```ts
   * await Yielded([10, 9, 1]).toSortedIncrementally((a, b) => a - b);
   * // => [1, 9, 10]
   * ```
   */
  toSortedIncrementally(
    compare?: (previous: T, next: T) => number,
  ): Promise<T[]>;
  /**
   * Every item, last first.
   *
   * @example
   * ```ts
   * await Yielded([1, 2, 3]).toReversed();
   * // => [3, 2, 1]
   * ```
   */
  toReversed(): Promise<T[]>;
  /**
   * The last `count` items, in their order, holding no more than `count` at
   * a time.
   *
   * @param count A whole number from 0, or `Infinity`.
   * @example
   * ```ts
   * await Yielded([1, 2, 3]).toLast(2);
   * // => [2, 3]
   * ```
   */
  toLast(count: number): Promise<T[]>;

  /**
   * The first item, and the source is closed without reading another. An
   * empty pipeline gives `defaultValue`, which is `undefined` without one.
   *
   * @example
   * ```ts
   * await Yielded([3, 1, 2]).first();
   * // => 3
   * await Yielded([]).first("none");
   * // => "none"
   * ```
   */
  first(): Promise<T | undefined>;
  first<TDefault>(defaultValue: TDefault): Promise<T | TDefault>;
  /**
   * The last item. An empty pipeline gives `defaultValue`, which is
   * `undefined` without one.
   *
   * @example
   * ```ts
   * await Yielded([3, 1, 2]).last();
   * // => 2
   * ```
   */
  last(): Promise<T | undefined>;
  last<TDefault>(defaultValue: TDefault): Promise<T | TDefault>;
  /**
   * The first item `predicate` is truthy for, or `undefined`. The source is
   * closed at that item. A type guard narrows the result.
   *
   * @param predicate Called with each item and its index. It is sync.
   * @example
   * ```ts
   * await Yielded([3, 1, 2]).find((n) => n < 3);
   * // => 1
   * ```
   */
  find<TOut extends T>(
    predicate: (next: T, index: number) => next is TOut,
  ): Promise<TOut | undefined>;
  find<R>(
    predicate: (next: T, index: number) => INotPromise<R>,
  ): Promise<T | undefined>;
  /**
   * Whether `predicate` is truthy for any item. The source is closed at the
   * first one it is. An empty pipeline gives `false`.
   *
   * @param predicate Called with each item and its index. It is sync.
   * @example
   * ```ts
   * await Yielded([3, 1, 2]).some((n) => n > 2);
   * // => true
   * ```
   */
  some<R>(
    predicate: (next: T, index: number) => INotPromise<R>,
  ): Promise<boolean>;
  /**
   * Whether `predicate` is truthy for every item. The source is closed at
   * the first one it isn't. An empty pipeline gives `true`.
   *
   * @param predicate Called with each item and its index. It is sync.
   * @example
   * ```ts
   * await Yielded([3, 1, 2]).every((n) => n > 2);
   * // => false
   * ```
   */
  every<R>(
    predicate: (next: T, index: number) => INotPromise<R>,
  ): Promise<boolean>;

  /**
   * How many items there are.
   *
   * @example
   * ```ts
   * await Yielded([3, 1, 2], Yielded.filter((n) => n > 1)).count();
   * // => 2
   * ```
   */
  count(): Promise<number>;
  /**
   * The sum of what `selector` gives for each item: 0 for an empty pipeline.
   *
   * @example
   * ```ts
   * await Yielded([{ price: 2 }, { price: 3 }]).sumBy((item) => item.price);
   * // => 5
   * ```
   */
  sumBy(selector: (next: T, index: number) => number): Promise<number>;
  /**
   * The item `selector` gives the smallest number for: the first of equal
   * ones.
   *
   * It rejects with a `TypeError` when the pipeline is empty and no
   * `defaultValue` was given, and when `selector` gives `NaN` for an item.
   *
   * @example
   * ```ts
   * await Yielded([{ price: 3 }, { price: 2 }]).minBy((item) => item.price);
   * // => { price: 2 }
   * ```
   */
  minBy(selector: (next: T, index: number) => number): Promise<T>;
  minBy<TDefault>(
    selector: (next: T, index: number) => number,
    defaultValue: TDefault,
  ): Promise<T | TDefault>;
  /**
   * The item `selector` gives the largest number for: the first of equal
   * ones.
   *
   * It rejects with a `TypeError` when the pipeline is empty and no
   * `defaultValue` was given, and when `selector` gives `NaN` for an item.
   *
   * @example
   * ```ts
   * await Yielded([{ price: 3 }, { price: 2 }]).maxBy((item) => item.price);
   * // => { price: 3 }
   * ```
   */
  maxBy(selector: (next: T, index: number) => number): Promise<T>;
  maxBy<TDefault>(
    selector: (next: T, index: number) => number,
    defaultValue: TDefault,
  ): Promise<T | TDefault>;
  /**
   * The items by the key `keySelector` gives each, in an object without a
   * prototype, as `Object.groupBy` returns. Every key in `groups` is in the
   * result, with an empty array if no item had it.
   *
   * @example
   * ```ts
   * const parity = (n: number) => (n % 2 === 0 ? "even" : "odd");
   *
   * await Yielded([1, 2, 3]).groupBy(parity);
   * // => { odd: [1, 3], even: [2] }
   * await Yielded([1, 3]).groupBy(parity, ["even"]);
   * // => { even: [], odd: [1, 3] }
   * ```
   */
  groupBy<TKey extends PropertyKey, const TGroups extends PropertyKey>(
    keySelector: (next: T, index: number) => TKey,
    groups: readonly TGroups[],
  ): Promise<
    Record<TGroups, T[]> & Partial<Record<Exclude<TKey, TGroups>, T[]>>
  >;
  groupBy<TKey extends PropertyKey>(
    keySelector: (next: T, index: number) => TKey,
  ): Promise<Partial<Record<TKey, T[]>>>;
  /**
   * Folds the items into one value: `reducer` gets the value so far and the
   * next item, and returns the new value.
   *
   * Without `initialValue` the first item starts it, and an empty pipeline
   * rejects with a `TypeError`, as `Iterator.prototype.reduce` does.
   *
   * @example
   * ```ts
   * await Yielded([1, 2, 3]).reduce((sum, n) => sum + n, 0);
   * // => 6
   * ```
   */
  reduce<TOut>(
    reducer: (acc: TOut, next: T, index: number) => INotPromise<TOut>,
    initialValue: INotPromise<TOut>,
  ): Promise<TOut>;
  reduce(reducer: (acc: T, next: T, index: number) => T): Promise<T>;

  /**
   * Calls `callback` with each item, and resolves when all are read.
   *
   * @param callback Called with each item and its index. It is sync: to
   *   await something for each item, use `Yielded.tap` and `consume()`.
   * @example
   * ```ts
   * await Yielded(["a", "b"]).forEach((item, index) => console.log(index, item));
   * // logs 0 "a", then 1 "b"
   * ```
   */
  forEach<R>(
    callback: (next: T, index: number) => INotPromise<R>,
  ): Promise<void>;
  /**
   * Reads the pipeline to its end and gives nothing: for a pipeline that is
   * run for what its operators do.
   *
   * @example
   * ```ts
   * await Yielded(files, Yielded.tap((file) => upload(file))).consume();
   * ```
   */
  consume(): Promise<void>;

  /**
   * The next item, as an async iterator gives it: `{ done: false, value }`,
   * or `{ done: true }` once the pipeline has ended. Calls run one at a
   * time, in the order they were made.
   */
  next(): Promise<IteratorResult<T, undefined>>;
  /**
   * Closes the pipeline and its source: what `for await…of` calls when its
   * loop is left early. It waits for a `next()` that is running.
   */
  return(): Promise<IteratorResult<T, undefined>>;
  /**
   * The pipeline itself. Once it has been read from or returned, asking for
   * it throws a `TypeError`: a pipeline is read once.
   */
  [Symbol.asyncIterator](): IYieldedPipeline<T>;
  /** Closes the pipeline as `return()` does, for `await using`. */
  [Symbol.asyncDispose](): Promise<void>;
}
