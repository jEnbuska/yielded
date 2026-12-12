// The public types of what `Yielded(…)` takes and returns.

export type IYieldedOptions = {
  /** Aborting it stops the pipeline, which throws or rejects with its reason. */
  signal?: AbortSignal;
};

type ISyncSource<T = unknown> =
  | Iterable<T, unknown, unknown>
  | Iterator<T, unknown, unknown>;
type IAsyncSource<T = unknown> = AsyncIterable<T, unknown, unknown>;

/**
 * What `Yielded(source, …)` reads. An iterable or an iterator gives a sync
 * pipeline; an async iterable, or a `Promise` of any of them, an async one.
 */
export type IYieldedSource =
  | ISyncSource
  | IAsyncSource
  | Promise<ISyncSource | IAsyncSource>;

/** The items a source gives. */
export type ISourceItem<TSource extends IYieldedSource> =
  TSource extends ISyncSource<infer T>
    ? T
    : Awaited<TSource> extends IAsyncSource<infer T> | ISyncSource<infer T>
      ? T
      : never;

/** Whether a source starts an async pipeline. */
export type ISourceIsAsync<TSource extends IYieldedSource> =
  TSource extends ISyncSource ? false : true;

type IResolved<TResult, TAsync extends boolean> = TAsync extends true
  ? Promise<TResult>
  : TResult;

/**
 * The resolvers: each reads the pipeline and returns a value, itself in a sync
 * pipeline and as a `Promise` in an async one. Their callbacks are sync in
 * both: a `Promise` a callback returns is not awaited.
 */
export interface IYieldedResolvers<T, TAsync extends boolean> {
  /** Every item, in an array. */
  toArray(): IResolved<T[], TAsync>;
  /** Every distinct item, in a `Set`. */
  toSet(): IResolved<Set<T>, TAsync>;
  /** Every item, sorted as `Array.prototype.sort` sorts once all are read. */
  toSorted(
    compare?: (previous: T, next: T) => number,
  ): IResolved<T[], TAsync>;
  /** Every item, kept sorted as each arrives. */
  toSortedIncrementally(
    compare?: (previous: T, next: T) => number,
  ): IResolved<T[], TAsync>;
  /** Every item, last first. */
  toReversed(): IResolved<T[], TAsync>;
  /** The last `count` items, holding no more than `count` at a time. */
  toLast(count: number): IResolved<T[], TAsync>;

  /** The first item, and the source is closed without reading another. */
  first(): IResolved<T | undefined, TAsync>;
  first<TDefault>(defaultValue: TDefault): IResolved<T | TDefault, TAsync>;
  /** The last item. */
  last(): IResolved<T | undefined, TAsync>;
  last<TDefault>(defaultValue: TDefault): IResolved<T | TDefault, TAsync>;
  /** The first item `predicate` is truthy for; the source is closed there. */
  find<TOut extends T>(
    predicate: (next: T, index: number) => next is TOut,
  ): IResolved<TOut | undefined, TAsync>;
  find(
    predicate: (next: T, index: number) => unknown,
  ): IResolved<T | undefined, TAsync>;
  /** Whether `predicate` is truthy for any item; the source is closed there. */
  some(predicate: (next: T, index: number) => unknown): IResolved<
    boolean,
    TAsync
  >;
  /** Whether `predicate` is truthy for every item; it stops at the first not. */
  every(
    predicate: (next: T, index: number) => unknown,
  ): IResolved<boolean, TAsync>;

  /** How many items there are. */
  count(): IResolved<number, TAsync>;
  /** The sum of what `selector` gives for each item. */
  sumBy(selector: (next: T, index: number) => number): IResolved<
    number,
    TAsync
  >;
  /**
   * The item `selector` gives the smallest number for. Without a default
   * value, an empty pipeline throws a `TypeError`.
   */
  minBy(selector: (next: T, index: number) => number): IResolved<T, TAsync>;
  minBy<TDefault>(
    selector: (next: T, index: number) => number,
    defaultValue: TDefault,
  ): IResolved<T | TDefault, TAsync>;
  /**
   * The item `selector` gives the largest number for. Without a default
   * value, an empty pipeline throws a `TypeError`.
   */
  maxBy(selector: (next: T, index: number) => number): IResolved<T, TAsync>;
  maxBy<TDefault>(
    selector: (next: T, index: number) => number,
    defaultValue: TDefault,
  ): IResolved<T | TDefault, TAsync>;
  /**
   * The items by the key `keySelector` gives each. Every key in `groups` is
   * in the result, with an empty array if no item had it.
   */
  groupBy<TKey extends PropertyKey, const TGroups extends PropertyKey>(
    keySelector: (next: T, index: number) => TKey,
    groups: readonly TGroups[],
  ): IResolved<
    Record<TGroups, T[]> & Partial<Record<Exclude<TKey, TGroups>, T[]>>,
    TAsync
  >;
  groupBy<TKey extends PropertyKey>(
    keySelector: (next: T, index: number) => TKey,
  ): IResolved<Partial<Record<TKey, T[]>>, TAsync>;
  /**
   * Folds the items into one value. Without an initial value the first item
   * starts it, and an empty pipeline throws a `TypeError`.
   */
  reduce<TOut>(
    reducer: (acc: TOut, next: T, index: number) => TOut,
    initialValue: TOut,
  ): IResolved<TOut, TAsync>;
  reduce(
    reducer: (acc: T, next: T, index: number) => T,
  ): IResolved<T, TAsync>;

  /** Calls `callback` with each item. */
  forEach(
    callback: (next: T, index: number) => unknown,
  ): IResolved<void, TAsync>;
  /** Reads the pipeline to its end. */
  consume(): IResolved<void, TAsync>;
}

/**
 * A sync pipeline: its resolvers return the value itself, and it is its own
 * iterator, so `for…of` and spreading read it too.
 */
export interface IYielded<T> extends IYieldedResolvers<T, false> {
  next(): IteratorResult<T, undefined>;
  /** Closes the pipeline and its source. */
  return(): IteratorResult<T, undefined>;
  [Symbol.iterator](): IYielded<T>;
  [Symbol.dispose](): void;
}

/**
 * An async pipeline: its resolvers return a `Promise`, and it is its own
 * async iterator, so `for await…of` reads it too.
 */
export interface IAsyncYielded<T> extends IYieldedResolvers<T, true> {
  next(): Promise<IteratorResult<T, undefined>>;
  /** Closes the pipeline and its source. */
  return(): Promise<IteratorResult<T, undefined>>;
  [Symbol.asyncIterator](): IAsyncYielded<T>;
  [Symbol.asyncDispose](): Promise<void>;
}
