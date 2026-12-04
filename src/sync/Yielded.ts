import { AsyncYielded } from "../async/AsyncYielded.ts";
import type { IAsyncYielded } from "../async/types.ts";
import type { IMaybeAsync, IYieldedSignalOptions } from "../general/types.ts";
import type { IFlatMapSource } from "../generators/apply/flatMap.ts";
import { syncToAwaited } from "../generators/apply/awaited.ts";
import { untilAborted } from "../generators/apply/utils/untilAborted.ts";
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
  AsyncSource,
  type IYieldedSource,
  SyncSource,
} from "../generators/source.ts";
import type { IYieldedGenerator } from "../generators/types.ts";
import { toCount, toParallelCount } from "../general/utils/count.ts";
import { ParallelYielded } from "../parallel/ParallelYielded.ts";
import type { IParallelYielded } from "../parallel/types.ts";
import { YieldedResolver } from "../resolvers/sync/YieldedResolver.ts";
import type { IYielded } from "./types.ts";

export class Yielded<T> extends YieldedResolver<T> implements IYielded<T> {
  private constructor(
    generator: IYieldedSyncGenerator<T>,
    source?: IYieldedSource,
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

  /** Creates Yielded from any Iterable (Array, Set, Generator, ...)
   *
   * See {@link https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Iterator/from}
   *
   * A sync source takes no signal, and a pipeline that stays sync has none:
   * nothing else runs while it runs. To stop it from outside, give the signal
   * to `awaited({ signal })` or `parallel(count, { signal })`: it then covers
   * the whole pipeline, the sync steps before them included. Passing a signal
   * here throws a `TypeError`.
   *
   * @example
   * Yielded<number>.from([1,2,3])
   * @example
   * ```ts
   * const controller = new AbortController();
   * try {
   *   await Yielded.from([1, 2, 3, 4, 5])
   *     .map((n) => n * 10)
   *     .awaited({ signal: controller.signal })
   *     .forEach((n) => {
   *       if (n === 20) controller.abort();
   *     }); // sees 10 and 20, then rejects
   * } catch (error) {
   *   error === controller.signal.reason; // true: an AbortError
   * }
   * ```
   * */
  static from<T>(iterable: Iterable<T, unknown, unknown>): IYielded<T>;

  /** Creates AsyncYielded from a Promise of an array
   *
   * `options.signal` is an `AbortSignal` for the whole pipeline: every
   * operator, `awaited()` and `parallel(n)` after `from` carries it. If it
   * aborts before the resolver settles, the resolver rejects with the signal's
   * `reason` right away, as `fetch` does (an `AbortError` `DOMException`,
   * unless `abort(reason)` was given one), and every step of the pipeline is
   * closed, the source included (its `finally` blocks run). A signal that is
   * already aborted when the resolver starts rejects before anything is read.
   * Iterating with `for await` throws the same way. Once the resolver settles,
   * the pipeline no longer listens to the signal. No callback starts after the
   * abort: one already running isn't stopped, but its result goes no further.
   * The signal isn't passed to the callbacks, except to `lift`'s middleware, as
   * its second argument. A pipeline has one signal: giving `awaited()` or
   * `parallel()` another one throws a `TypeError`.
   *
   * @example
   * Yielded<number>.from(Promise.resolve([1,2,3]))
   */
  static from<T>(
    promise: Promise<Iterable<T>>,
    options?: IYieldedSignalOptions,
  ): IAsyncYielded<T>;

  /** Creates AsyncYielded from any AsyncIterable
   *
   * `options.signal` is an `AbortSignal` for the whole pipeline: every
   * operator, `awaited()` and `parallel(n)` after `from` carries it. If it
   * aborts before the resolver settles, the resolver rejects with the signal's
   * `reason` right away, as `fetch` does (an `AbortError` `DOMException`,
   * unless `abort(reason)` was given one), and every step of the pipeline is
   * closed, the source included (its `finally` blocks run). A signal that is
   * already aborted when the resolver starts rejects before anything is read.
   * Iterating with `for await` throws the same way. Once the resolver settles,
   * the pipeline no longer listens to the signal. No callback starts after the
   * abort: one already running isn't stopped, but its result goes no further.
   * The signal isn't passed to the callbacks, except to `lift`'s middleware, as
   * its second argument. A pipeline has one signal: giving `awaited()` or
   * `parallel()` another one throws a `TypeError`.
   *
   * @example
   * Yielded.from(asyncGeneratorFunction())
   * @example
   * ```ts
   * const controller = new AbortController();
   * const result = await Yielded.from(fetchPages(), { signal: controller.signal })
   *   .parallel(10)
   *   .map(async (page) => await processPage(page))
   *   .toArray();
   * // controller.abort() rejects it with controller.signal.reason, and closes
   * // the pipeline, the source included
   * ```
   * */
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
      const asyncSource = new AsyncSource(iterable, signal);
      return new AsyncYielded(asyncSource, asyncSource) as any;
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
    return new AsyncYielded<Awaited<T>>(
      syncToAwaited(untilAborted(this.generator, this.source)),
      this.source,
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
      parallel(this.generator, count, this.source),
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
