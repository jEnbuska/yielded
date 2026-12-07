import { AsyncYielded } from "../async/AsyncYielded.ts";
import type { IAsyncYielded } from "../async/types.ts";
import type { IMaybeAsync } from "../types.ts";
import type { IFlatMapSource } from "../../operators/flatMap/index.ts";
import { syncToAwaited } from "../../operators/awaited/index.ts";
import { untilAborted } from "../../operators/utils/untilAborted.ts";
import { batchSync } from "../../operators/batch/index.ts";
import { dropLastSync } from "../../operators/dropLast/index.ts";
import { flatSync } from "../../operators/flat/index.ts";
import { mapPairwiseSync } from "../../operators/mapPairwise/index.ts";
import { parallel } from "../../operators/parallel/index.ts";
import { takeWhileSync } from "../../operators/takeWhile/index.ts";
import { tapSync } from "../../operators/tap/index.ts";
import type {
  IYieldedSyncGenerator,
  IYielded,
  IYieldedFromGenerator,
} from "./types.ts";
import { AsyncSource } from "../async/AsyncSource.ts";
import { syncSource } from "./SyncSource.ts";
import { PipelineController } from "../../pipeline/PipelineSignal.ts";
import { toCount, toParallelCount } from "../../utils/count.ts";
import { ParallelYielded } from "../parallel/ParallelYielded.ts";
import type { IParallelYielded } from "../parallel/types.ts";
import { YieldedResolver } from "./YieldedResolver.ts";
import {
  isAsyncSource,
  toAsyncIterable,
  toAbortSignal,
  toIterable,
} from "../../from/index.ts";
import type { IYieldedSignalOptions } from "../../from/index.ts";

export class Yielded<T> extends YieldedResolver<T> implements IYielded<T> {
  private constructor(
    generator: IYieldedSyncGenerator<T>,
    abortSignal: AbortSignal | undefined,
  ) {
    super(generator, abortSignal);
  }

  /**
   * Starts a sync pipeline over `iterable`: an array, a string, a `Set`, a
   * `Map`, a generator or any other iterable. It reads nothing until a
   * resolver or a loop consumes the pipeline, and its resolvers return the
   * value itself. A value that is async iterable too is read through its
   * `[Symbol.iterator]`, and still gives a sync pipeline. A value that isn't
   * an object or a string throws a `TypeError`. As `Iterator.from`, it takes
   * any other object as an iterator, and one that isn't throws a
   * `TypeError` at its first read.
   *
   * It's built on `Iterator.from(iterable)`, and has its methods until the
   * first step: no `return()` over an array, a `Set`, a `Map` or a string,
   * whose iterators have none, and a generator's own `return()` and
   * `throw()`. A stop closes only what it read, so after `find()` over an
   * array, the next resolver gets the rest.
   *
   * `options.signal` is an `AbortSignal` for the whole pipeline. While the
   * pipeline stays sync, the source reads nothing after the abort, and the
   * resolver throws its `reason` once it's done. After `awaited()` or
   * `parallel()`, the resolver rejects with it. A `signal` that isn't an
   * `AbortSignal` or `undefined` throws a `TypeError`.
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
   * @see {@link https://github.com/jEnbuska/yielded/blob/main/src/from/README.md | Yielded.from in the docs}
   */
  static from<T>(
    generator: Generator<T, unknown, unknown>,
    options?: IYieldedSignalOptions,
  ): IYieldedFromGenerator<T>;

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
   * @see {@link https://github.com/jEnbuska/yielded/blob/main/src/from/README.md | Yielded.from in the docs}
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
   * @see {@link https://github.com/jEnbuska/yielded/blob/main/src/from/README.md | Yielded.from in the docs}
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
   * @see {@link https://github.com/jEnbuska/yielded/blob/main/src/from/README.md | Yielded.from in the docs}
   */
  static from<T>(
    asyncIterable: IMaybeAsync<
      AsyncIterable<T, unknown, unknown> | AsyncGenerator<T, unknown, unknown>
    >,
    options?: IYieldedSignalOptions,
  ): IAsyncYielded<T>;

  static from(source: any, options?: IYieldedSignalOptions) {
    const abortSignal = toAbortSignal(options?.signal);
    if (isAsyncSource(source)) {
      const iterable = toAsyncIterable(source);
      const controller = new PipelineController(abortSignal, () =>
        asyncSource.return(),
      );
      const asyncSource = new AsyncSource(iterable, controller);
      return new AsyncYielded(asyncSource, controller) as any;
    }
    return new Yielded(
      syncSource(toIterable(source), abortSignal),
      abortSignal,
    ) as any;
  }

  #next<TNext, TArgs extends any[]>(
    next: (
      generator: IYieldedSyncGenerator<T>,
      ...args: TArgs
    ) => IYieldedSyncGenerator<TNext>,
    ...args: TArgs
  ): IYielded<TNext> {
    return new Yielded<TNext>(next(this.generator, ...args), this.abortSignal);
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

  /**
   * The sync steps, for the async or parallel flow after them: that flow's
   * own `IPipelineSignal`, over the user's `AbortSignal`, and the steps read
   * through `untilAborted`, which that signal's abort closes once. The sync
   * flow has no `IPipelineSignal` (#411), and the other flows' abort at the
   * end of a run doesn't reach the sync pipeline they're built from.
   */
  #toFlow() {
    const signal = new PipelineController(this.abortSignal, () =>
      input.return?.(),
    );
    const input = untilAborted(this.generator, signal);
    return { input, signal };
  }

  awaited(): IAsyncYielded<Awaited<T>> {
    const { input, signal } = this.#toFlow();
    return new AsyncYielded<Awaited<T>>(syncToAwaited(input), signal);
  }

  parallel(parallelCount: number): IParallelYielded<Awaited<T>> {
    parallelCount = toParallelCount(parallelCount);
    const { input, signal } = this.#toFlow();
    return new ParallelYielded<Awaited<T>>(
      parallel(input, signal, parallelCount),
      parallelCount,
      signal,
    );
  }

  mapPairwise<TOut>(mapper: (previous: T, next: T) => TOut) {
    return this.#next(mapPairwiseSync, mapper);
  }

  batch(...args: Parameters<IYielded<T>["batch"]>) {
    return this.#next(batchSync, ...args);
  }
}
