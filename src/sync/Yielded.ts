import { AsyncYielded } from "../async/AsyncYielded.ts";
import type { IAsyncYielded } from "../async/types.ts";
import type { IMaybeAsync, IYieldedSignalOptions } from "../general/types.ts";
import type { IFlatMapSource } from "../generators/apply/flatMap.ts";
import { syncToAwaited } from "../generators/apply/awaited.ts";
import { untilAborted } from "../generators/apply/utils/untilAborted.ts";
import { batchSync } from "../generators/apply/batch.ts";
import { dropLastSync } from "../generators/apply/dropLast.ts";
import { flatSync } from "../generators/apply/flat.ts";
import { mapPairwiseSync } from "../generators/apply/mapPairwise.ts";
import { parallel } from "../generators/apply/parallel.ts";
import { takeWhileSync } from "../generators/apply/takeWhile.ts";
import { tapSync } from "../generators/apply/tap.ts";
import {
  isAsyncIterable,
  isIterable,
  isIterator,
} from "../generators/apply/utils/iteration.ts";
import type { IYieldedSyncGenerator } from "../generators/sync/types.ts";
import { AsyncSource } from "../generators/AsyncSource.ts";
import { SyncSource } from "../generators/SyncSource.ts";
import {
  PipelineController,
  type PipelineSignal,
} from "../general/PipelineSignal.ts";
import { toCount, toParallelCount } from "../general/utils/count.ts";
import { describe } from "../general/utils/describe.ts";
import { ParallelYielded } from "../parallel/ParallelYielded.ts";
import type { IParallelYielded } from "../parallel/types.ts";
import { YieldedResolver } from "../resolvers/sync/YieldedResolver.ts";
import type { IYielded } from "./types.ts";

// A source with `[Symbol.iterator]` gives a sync pipeline even when it's
// async iterable too, as the first `from` overload types it (#163).
function isAsyncSource(source: unknown): boolean {
  return (
    !isIterable(source) &&
    (isAsyncIterable(source) || source instanceof Promise)
  );
}

export class Yielded<T> extends YieldedResolver<T> implements IYielded<T> {
  private constructor(
    generator: IYieldedSyncGenerator<T>,
    signal: PipelineSignal,
  ) {
    super(generator, signal);
  }

  /**
   * Starts a sync pipeline over `iterable`: an array, a string, a `Set`, a
   * `Map`, a generator or any other iterable. It reads nothing until a
   * resolver or a loop consumes the pipeline, and its resolvers return the
   * value itself. A value that is async iterable too is read through its
   * `[Symbol.iterator]`, and still gives a sync pipeline. A value that isn't
   * an iterable, an async iterable, an iterator or a `Promise` throws a
   * `TypeError`.
   *
   * `options.signal` is an `AbortSignal` for the whole pipeline. While the
   * pipeline stays sync, the source reads nothing after the abort, and the
   * resolver throws its `reason` once it's done. After `awaited()` or
   * `parallel()`, the resolver rejects with it.
   *
   * @example
   * ```ts
   * Yielded.from([1, 2, 3])
   *   .map((n) => n * 2)
   *   .toArray(); // => [2, 4, 6]
   *
   * Yielded.from("abc").toArray(); // => ["a", "b", "c"]
   * ```
   *
   * @see {@link https://github.com/jEnbuska/yielded/blob/main/docs/operators/from.md | Yielded.from in the docs}
   */
  static from<T>(
    iterable: Iterable<T, unknown, unknown>,
    options?: IYieldedSignalOptions,
  ): IYielded<T>;

  /**
   * Starts a sync pipeline over a plain iterator, an object with a `next()`
   * method but no `[Symbol.iterator]()`, as `Iterator.from` reads it. The
   * pipeline closes it with its `return()`, if it has one, when it stops
   * early. An iterator whose `next()` returns a `Promise` isn't awaited: give
   * it a `[Symbol.asyncIterator]()` method instead.
   *
   * @example
   * ```ts
   * let n = 0;
   * const counter = { next: () => ({ value: n++, done: n > 3 }) };
   *
   * Yielded.from(counter).toArray(); // => [0, 1, 2]
   * ```
   *
   * @see {@link https://github.com/jEnbuska/yielded/blob/main/docs/operators/from.md | Yielded.from in the docs}
   */
  static from<T>(
    iterator: Iterator<T, unknown, unknown>,
    options?: IYieldedSignalOptions,
  ): IYielded<T>;

  /**
   * Starts an async pipeline over the iterable or the iterator `promise`
   * resolves to. The
   * pipeline awaits it when it runs, and its resolvers return a `Promise`. A
   * rejected `promise` rejects the resolver, and so does one that resolves to
   * a value `Yielded.from` doesn't take, with a `TypeError`.
   *
   * `options.signal` is an `AbortSignal` for the whole pipeline: when it
   * aborts, the resolver rejects with its `reason`, and every step is closed,
   * the source included.
   *
   * @example
   * ```ts
   * await Yielded.from(Promise.resolve([1, 2, 3]))
   *   .map((n) => n * 2)
   *   .toArray(); // => [2, 4, 6]
   * ```
   *
   * @see {@link https://github.com/jEnbuska/yielded/blob/main/docs/operators/from.md | Yielded.from in the docs}
   */
  static from<T>(
    promise: Promise<Iterable<T> | Iterator<T>>,
    options?: IYieldedSignalOptions,
  ): IAsyncYielded<T>;

  /**
   * Starts an async pipeline over `asyncIterable`, an async generator or any
   * other async iterable without a `[Symbol.iterator]`, or a `Promise` of one. It reads nothing until a
   * resolver or a `for await` loop consumes the pipeline, and its resolvers
   * return a `Promise`.
   *
   * `options.signal` is an `AbortSignal` for the whole pipeline: when it
   * aborts, the resolver rejects with its `reason`, and every step is closed,
   * the source included.
   *
   * @example
   * ```ts
   * async function* pages() {
   *   yield "page 1";
   *   yield "page 2";
   * }
   *
   * await Yielded.from(pages())
   *   .map((page) => page.toUpperCase())
   *   .toArray(); // => ["PAGE 1", "PAGE 2"]
   * ```
   *
   * @see {@link https://github.com/jEnbuska/yielded/blob/main/docs/operators/from.md | Yielded.from in the docs}
   */
  static from<T>(
    asyncIterable: IMaybeAsync<
      AsyncIterable<T, unknown, unknown> | AsyncGenerator<T, unknown, unknown>
    >,
    options?: IYieldedSignalOptions,
  ): IAsyncYielded<T>;

  static from(source: any, options?: IYieldedSignalOptions) {
    const signal = options?.signal;
    if (isAsyncSource(source)) {
      const iterable = toAsyncIterable(source);
      const controller = new PipelineController(signal, () =>
        asyncSource.return(),
      );
      const asyncSource = new AsyncSource(iterable, controller);
      return new AsyncYielded(asyncSource, controller) as any;
    }
    // Before the controller, which listens to `signal`: a source that isn't
    // one throws without leaving a listener behind.
    const iterable = toIterable(source);
    const controller = new PipelineController(signal, () =>
      syncSource.return(),
    );
    const syncSource = new SyncSource(iterable, controller);
    return new Yielded(syncSource, controller) as any;
  }

  #next<TNext, TArgs extends any[]>(
    next: (
      generator: IYieldedSyncGenerator<T>,
      ...args: TArgs
    ) => IYieldedSyncGenerator<TNext>,
    ...args: TArgs
  ): IYielded<TNext> {
    return new Yielded<TNext>(next(this.generator, ...args), this.signal);
  }

  filter<TOut extends T>(
    predicate: (next: T, index: number) => next is TOut,
  ): IYielded<TOut>;

  filter(predicate: (next: T, index: number) => unknown): IYielded<T>;

  filter(predicate: (next: T, index: number) => unknown): IYielded<T> {
    return this.#next((generator) => generator.filter(predicate));
  }

  map<TOut>(mapper: (next: T, index: number) => TOut): IYielded<TOut> {
    return this.#next((generator) => generator.map(mapper));
  }

  drop(count: number): IYielded<T> {
    count = toCount("drop", count);
    return this.#next((generator) => generator.drop(count));
  }

  take(count: number) {
    count = toCount("take", count);
    return this.#next((generator) => generator.take(count));
  }

  flat<Depth extends number = 1>(
    depth?: Depth,
  ): IYielded<FlatArray<T[], Depth>> {
    return this.#next(flatSync, depth);
  }

  flatMap<TOut>(
    flatMapper: (next: T, index: number) => IFlatMapSource<TOut, "sync">,
  ): IYielded<TOut> {
    return this.#next((generator) => generator.flatMap(flatMapper));
  }

  dropLast(count: number) {
    count = toCount("dropLast", count);
    return this.#next(dropLastSync, count);
  }

  takeWhile(...args: Parameters<IYielded<T>["takeWhile"]>) {
    return this.#next(takeWhileSync, ...args);
  }

  tap(...args: Parameters<IYielded<T>["tap"]>) {
    return this.#next(tapSync, ...args);
  }

  awaited(): IAsyncYielded<Awaited<T>> {
    return new AsyncYielded<Awaited<T>>(
      syncToAwaited(untilAborted(this.generator, this.signal)),
      this.signal,
    );
  }

  parallel(parallelCount: number): IParallelYielded<Awaited<T>> {
    parallelCount = toParallelCount(parallelCount);
    return new ParallelYielded<Awaited<T>>(
      parallel(this.generator, this.signal, parallelCount),
      parallelCount,
      this.signal,
    );
  }

  mapPairwise<TOut>(mapper: (previous: T, next: T) => TOut) {
    return this.#next(mapPairwiseSync, mapper);
  }

  batch(...args: Parameters<IYielded<T>["batch"]>) {
    return this.#next(batchSync, ...args);
  }
}

/**
 * A sync source as an iterable: an iterable as it is, and a plain iterator
 * wrapped by `Iterator.from`, which forwards `return()` to it. Anything else,
 * an object whose `next` isn't a function included, throws a `TypeError`.
 */
function toIterable(source: unknown): Iterable<unknown> {
  if (isIterable(source)) return source;
  if (isIterator(source)) return Iterator.from(source);
  throw new TypeError(
    `Yielded.from(source): source must be an iterable, an async iterable, an iterator or a Promise of one, but got ${describe(source)}`,
  );
}

/**
 * An async source as an async iterable: an async iterable as it is, and a
 * `Promise` as one that awaits it, then reads what it resolved to as
 * `Yielded.from` would: a value that isn't a source rejects with a
 * `TypeError`.
 */
function toAsyncIterable(
  source: AsyncIterable<unknown> | Promise<unknown>,
): AsyncIterable<unknown> {
  return isAsyncIterable(source) ? source : readResolved(source);
}

async function* readResolved(promise: Promise<unknown>) {
  const resolved = await promise;
  yield* isAsyncIterable(resolved) ? resolved : toIterable(resolved);
}
