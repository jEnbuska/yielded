import { AsyncYielded } from "../async/AsyncYielded.ts";
import type { IAsyncYielded } from "../async/types.ts";
import type { IMaybeAsync, IYieldedSignalOptions } from "../general/types.ts";
import type { IFlatMapSource } from "../generators/apply/flatMap.ts";
import { syncToAwaited } from "../generators/apply/awaited.ts";
import { batchSync } from "../generators/apply/batch.ts";
import { chunkBySync } from "../generators/apply/chunkBy.ts";
import { dropLastSync } from "../generators/apply/dropLast.ts";
import { flatSync } from "../generators/apply/flat.ts";
import { liftSync } from "../generators/apply/lift.ts";
import { mapPairwiseSync } from "../generators/apply/mapPairwise.ts";
import { parallel } from "../generators/apply/parallel.ts";
import { reversedSync } from "../generators/apply/reversed.ts";
import { sortedSync } from "../generators/apply/sorted.ts";
import { takeLastSync } from "../generators/apply/takeLast.ts";
import { takeWhileSync } from "../generators/apply/takeWhile.ts";
import { tapSync } from "../generators/apply/tap.ts";
import {
  isAsyncIterable,
  isIterable,
} from "../generators/apply/utils/iteration.ts";
import type { IYieldedSyncGenerator } from "../generators/sync/types.ts";
import {
  PipelineSignal,
  type IPipelineSource,
  SyncSource,
} from "../generators/source.ts";
import { asyncStep } from "../generators/step.ts";
import type { IYieldedGenerator } from "../generators/types.ts";
import { toCount, toParallelCount } from "../general/utils/count.ts";
import { ParallelYielded } from "../parallel/ParallelYielded.ts";
import type { IParallelYielded } from "../parallel/types.ts";
import { YieldedResolver } from "../resolvers/sync/YieldedResolver.ts";
import type { IYielded } from "./types.ts";

export class Yielded<T> extends YieldedResolver<T> implements IYielded<T> {
  private constructor(
    generator: IYieldedSyncGenerator<T>,
    source?: IPipelineSource,
  ) {
    super(generator, source);
  }

  static #extractIterable(source: any): any {
    if (source[Symbol.iterator]) {
      return source;
    }
    if (source[Symbol.asyncIterator]) {
      return source;
    }
    if (source && source instanceof Promise) {
      return (async function* () {
        const result = await source;
        if (isAsyncIterable(result) || isIterable(result)) yield* result;
        else yield result;
      })();
    }
    return [source];
  }

  /**
   * Starts a sync pipeline over `iterable`: an array, a string, a `Set`, a
   * `Map`, a generator or any other iterable. It reads nothing until a
   * resolver or a loop consumes the pipeline, and its resolvers return the
   * value itself.
   *
   * A sync source takes no signal. To stop the pipeline from outside, give
   * the signal to `awaited({ signal })` or `parallel(count, { signal })`: it
   * covers the steps before them too.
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
  static from<T>(iterable: Iterable<T, unknown, unknown>): IYielded<T>;

  /**
   * Starts an async pipeline over the iterable `promise` resolves to. The
   * pipeline awaits it when it runs, and its resolvers return a `Promise`. A
   * rejected `promise` rejects the resolver.
   *
   * `options.signal` is an `AbortSignal` for the whole pipeline: when it
   * aborts, the resolver rejects with its `reason`, and every step is closed,
   * the source included. A pipeline has one signal at most.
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
    promise: Promise<Iterable<T>>,
    options?: IYieldedSignalOptions,
  ): IAsyncYielded<T>;

  /**
   * Starts an async pipeline over `asyncIterable`, an async generator or any
   * other async iterable, or a `Promise` of one. It reads nothing until a
   * resolver or a `for await` loop consumes the pipeline, and its resolvers
   * return a `Promise`.
   *
   * `options.signal` is an `AbortSignal` for the whole pipeline: when it
   * aborts, the resolver rejects with its `reason`, and every step is closed,
   * the source included. A pipeline has one signal at most.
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
    const iterable: any = Yielded.#extractIterable(source);
    if (isAsyncIterable(source) || source instanceof Promise) {
      // The step over the source's iterator does its reads and its stop.
      const pipeline = new PipelineSignal();
      pipeline.setSignal(signal, "Yielded.from");
      return new AsyncYielded(
        iterable[Symbol.asyncIterator](),
        pipeline,
      ) as any;
    }
    if (signal !== undefined) {
      throw new TypeError(
        "Yielded.from: a sync source takes no signal. Give it to awaited({ signal }) or parallel(count, { signal }) instead",
      );
    }
    const syncSource = new SyncSource(iterable);
    return new Yielded(syncSource, syncSource) as any;
  }

  #next<TNext, TArgs extends any[]>(
    next: (
      generator: IYieldedSyncGenerator<T>,
      ...args: TArgs
    ) => IYieldedSyncGenerator<TNext>,
    ...args: TArgs
  ): IYielded<TNext> {
    return new Yielded<TNext>(next(this.generator, ...args), this.source);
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

  lift<TOut = never>(
    middleware: (
      generator: IYieldedGenerator<T, "sync">,
      signal: AbortSignal | undefined,
    ) => IYieldedGenerator<TOut, "sync">,
  ): IYielded<TOut> {
    return this.#next(liftSync, middleware, this.source);
  }

  dropLast(count: number) {
    count = toCount("dropLast", count);
    return this.#next(dropLastSync, count);
  }

  takeLast(count: number) {
    count = toCount("takeLast", count);
    return this.#next(takeLastSync, count);
  }

  takeWhile(...args: Parameters<IYielded<T>["takeWhile"]>) {
    return this.#next(takeWhileSync, ...args);
  }

  tap(...args: Parameters<IYielded<T>["tap"]>) {
    return this.#next(tapSync, ...args);
  }

  awaited(options?: IYieldedSignalOptions): IAsyncYielded<Awaited<T>> {
    this.source?.setSignal(options?.signal, "awaited");
    // Stopping it stops the sync source at once.
    return new AsyncYielded<Awaited<T>>(
      syncToAwaited(this.generator),
      this.source,
      this.source as SyncSource<unknown>,
    );
  }

  reversed() {
    return this.#next(reversedSync);
  }

  sorted(...args: Parameters<IYielded<T>["sorted"]>) {
    return this.#next(sortedSync, ...args);
  }

  parallel(
    count: number,
    options?: IYieldedSignalOptions,
  ): IParallelYielded<Awaited<T>> {
    count = toParallelCount(count);
    this.source?.setSignal(options?.signal, "parallel");
    return new ParallelYielded<Awaited<T>>(
      parallel(
        // Read directly: the parallel step awaits the items, several at once.
        asyncStep(this.generator, this.source as SyncSource<unknown>),
        count,
      ),
      count,
      this.source,
    );
  }

  mapPairwise<TOut>(mapper: (previous: T, next: T) => TOut) {
    return this.#next(mapPairwiseSync, mapper);
  }

  batch(...args: Parameters<IYielded<T>["batch"]>) {
    return this.#next(batchSync, ...args);
  }

  chunkBy(...args: Parameters<IYielded<T>["chunkBy"]>) {
    return this.#next(chunkBySync, ...args);
  }
}
