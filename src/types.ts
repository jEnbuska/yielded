// The public types of what `Yielded(…)` takes and returns.

/**
 * Which items may overtake which, when several are in work at once. It goes
 * with the count, as `concurrent: [3, "unordered"]`. A step is an operator:
 *
 * - `"many-per-step"`, the default: none can, though several can be in the
 *   same operator at once. It gives what one item at a time gives, and
 *   `batch` and `takeWhile` don't run in it;
 * - `"one-per-step"`: none can, because each operator has one item at a time,
 *   as on an assembly line;
 * - `"unordered"`: any can, and they come out as they're ready. `batch` and
 *   `takeWhile` don't run in it.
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
 * A count of 1 is one item at a time, so it takes no order but "one-per-step".
 */
export type IYieldedConcurrent =
  | number
  | readonly [count: number, order: IYieldedOrder]
  | [count: number, order: undefined]
  | [count: number];

export type IYieldedOptions = {
  /** How many items are in work at once, 1 by default, and in which order. */
  concurrent?: IYieldedConcurrent;
  /** Aborting it stops the pipeline, which rejects with its reason. */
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
 * A pipeline: what `Yielded(…)` returns. Its resolvers each read it and give a `Promise` of their result.
 * Their callbacks are sync: a `Promise` a callback returns is not awaited, and
 * their types refuse one.
 * It is its own async iterator, so `for await…of` reads it too.
 */
export interface IYieldedPipeline<T> {
  /** Every item, in an array. */
  toArray(): Promise<T[]>;
  /** Every distinct item, in a `Set`. */
  toSet(): Promise<Set<T>>;
  /** Every item, sorted as `Array.prototype.sort` sorts once all are read. */
  toSorted(compare?: (previous: T, next: T) => number): Promise<T[]>;
  /** Every item, kept sorted as each arrives. */
  toSortedIncrementally(
    compare?: (previous: T, next: T) => number,
  ): Promise<T[]>;
  /** Every item, last first. */
  toReversed(): Promise<T[]>;
  /** The last `count` items, holding no more than `count` at a time. */
  toLast(count: number): Promise<T[]>;

  /** The first item, and the source is closed without reading another. */
  first(): Promise<T | undefined>;
  first<TDefault>(defaultValue: TDefault): Promise<T | TDefault>;
  /** The last item. */
  last(): Promise<T | undefined>;
  last<TDefault>(defaultValue: TDefault): Promise<T | TDefault>;
  /** The first item `predicate` is truthy for; the source is closed there. */
  find<TOut extends T>(
    predicate: (next: T, index: number) => next is TOut,
  ): Promise<TOut | undefined>;
  find<R>(
    predicate: (next: T, index: number) => INotPromise<R>,
  ): Promise<T | undefined>;
  /** Whether `predicate` is truthy for any item; the source is closed there. */
  some<R>(
    predicate: (next: T, index: number) => INotPromise<R>,
  ): Promise<boolean>;
  /** Whether `predicate` is truthy for every item; it stops at the first not. */
  every<R>(
    predicate: (next: T, index: number) => INotPromise<R>,
  ): Promise<boolean>;

  /** How many items there are. */
  count(): Promise<number>;
  /** The sum of what `selector` gives for each item. */
  sumBy(selector: (next: T, index: number) => number): Promise<number>;
  /**
   * The item `selector` gives the smallest number for. Without a default
   * value, an empty pipeline rejects with a `TypeError`.
   */
  minBy(selector: (next: T, index: number) => number): Promise<T>;
  minBy<TDefault>(
    selector: (next: T, index: number) => number,
    defaultValue: TDefault,
  ): Promise<T | TDefault>;
  /**
   * The item `selector` gives the largest number for. Without a default
   * value, an empty pipeline rejects with a `TypeError`.
   */
  maxBy(selector: (next: T, index: number) => number): Promise<T>;
  maxBy<TDefault>(
    selector: (next: T, index: number) => number,
    defaultValue: TDefault,
  ): Promise<T | TDefault>;
  /**
   * The items by the key `keySelector` gives each. Every key in `groups` is
   * in the result, with an empty array if no item had it.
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
   * Folds the items into one value. Without an initial value the first item
   * starts it, and an empty pipeline rejects with a `TypeError`.
   */
  reduce<TOut>(
    reducer: (acc: TOut, next: T, index: number) => INotPromise<TOut>,
    initialValue: INotPromise<TOut>,
  ): Promise<TOut>;
  reduce(reducer: (acc: T, next: T, index: number) => T): Promise<T>;

  /** Calls `callback` with each item. */
  forEach<R>(
    callback: (next: T, index: number) => INotPromise<R>,
  ): Promise<void>;
  /** Reads the pipeline to its end. */
  consume(): Promise<void>;

  next(): Promise<IteratorResult<T, undefined>>;
  /** Closes the pipeline and its source. */
  return(): Promise<IteratorResult<T, undefined>>;
  [Symbol.asyncIterator](): IYieldedPipeline<T>;
  [Symbol.asyncDispose](): Promise<void>;
}
