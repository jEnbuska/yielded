import { AsyncYielded } from "../async/AsyncYielded.ts";
import type { IAsyncYielded } from "../async/types.ts";
import type { IMaybeAsync, IYieldedFromOptions } from "../general/types.ts";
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
import type {
  IDisposableParent,
  IYieldedGenerator,
} from "../generators/types.ts";
import { toCount, toParallelCount } from "../general/utils/count.ts";
import { ParallelYielded } from "../parallel/ParallelYielded.ts";
import type { IParallelYielded } from "../parallel/types.ts";
import { YieldedResolver } from "../resolvers/sync/YieldedResolver.ts";
import type { IYielded } from "./types.ts";

export class Yielded<T> extends YieldedResolver<T> implements IYielded<T> {
  private constructor(
    parent: IDisposableParent,
    generator: IYieldedSyncGenerator<T>,
    signal: AbortSignal | undefined,
  ) {
    super(parent, generator, signal);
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
   * `options.signal` is an `AbortSignal` for the whole pipeline: every
   * operator, `awaited()` and `parallel(n)` after `from` carries it. Aborting
   * it stops the pipeline: the resolver settles with what it has so far, as if
   * the source had ended, and the source is closed (its `finally` blocks run).
   * A signal that is already aborted when the resolver starts reads nothing.
   * Once the resolver settles, the pipeline no longer listens to the signal.
   * The signal isn't passed to the callbacks.
   *
   * @example
   * Yielded<number>.from([1,2,3])
   * @example
   * ```ts
   * const controller = new AbortController();
   * Yielded.from([1, 2, 3, 4, 5], { signal: controller.signal })
   *   .map((n) => n * 10)
   *   .forEach((n) => {
   *     if (n === 20) controller.abort();
   *   }); // sees 10 and 20, then stops
   * ```
   * */
  static from<T>(
    iterable: Iterable<T, unknown, unknown>,
    options?: IYieldedFromOptions,
  ): IYielded<T>;

  /** Creates AsyncYielded from a Promise of an array
   *
   * `options.signal` is an `AbortSignal` for the whole pipeline: every
   * operator, `awaited()` and `parallel(n)` after `from` carries it. Aborting
   * it stops the pipeline: the resolver settles with what it has so far, as if
   * the source had ended, and the source is closed (its `finally` blocks run).
   * A signal that is already aborted when the resolver starts reads nothing.
   * Once the resolver settles, the pipeline no longer listens to the signal.
   * The signal isn't passed to the callbacks.
   *
   * @example
   * Yielded<number>.from(Promise.resolve([1,2,3]))
   */
  static from<T>(
    promise: Promise<Iterable<T>>,
    options?: IYieldedFromOptions,
  ): IAsyncYielded<T>;

  /** Creates AsyncYielded from any AsyncIterable
   *
   * `options.signal` is an `AbortSignal` for the whole pipeline: every
   * operator, `awaited()` and `parallel(n)` after `from` carries it. Aborting
   * it stops the pipeline: the resolver settles with what it has so far, as if
   * the source had ended, and the source is closed (its `finally` blocks run).
   * A signal that is already aborted when the resolver starts reads nothing.
   * Once the resolver settles, the pipeline no longer listens to the signal.
   * The signal isn't passed to the callbacks.
   *
   * @example
   * Yielded.from(asyncGeneratorFunction())
   * @example
   * ```ts
   * const controller = new AbortController();
   * const result = await Yielded.from(hugeDataset, { signal: controller.signal })
   *   .parallel(10)
   *   .map(async (item) => await processItem(item))
   *   .toArray();
   * // controller.abort() stops the pipeline and closes the source
   * ```
   * */
  static from<T>(
    asyncIterable: IMaybeAsync<
      AsyncIterable<T, unknown, unknown> | AsyncGenerator<T, unknown, unknown>
    >,
    options?: IYieldedFromOptions,
  ): IAsyncYielded<T>;

  static from(source: any, options?: IYieldedFromOptions) {
    const signal = options?.signal;
    const iterable: any = Yielded.#extractIterable(source);
    if (isAsyncIterable(source) || source instanceof Promise) {
      return new AsyncYielded<unknown>(undefined, iterable, signal) as any;
    }
    return new Yielded<unknown>(
      undefined,
      (function* () {
        for (const next of iterable[Symbol.iterator]()) {
          yield next;
        }
      })(),
      signal,
    ) as any;
  }

  #next<TNext, TArgs extends any[]>(
    next: (
      generator: IYieldedSyncGenerator<T>,
      ...args: TArgs
    ) => IYieldedSyncGenerator<TNext>,
    ...args: TArgs
  ): IYielded<TNext> {
    return new Yielded<TNext>(
      this.generator,
      next(this.generator, ...args),
      this.signal,
    );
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
    ) => IYieldedGenerator<TOut, "sync">,
  ): IYielded<TOut> {
    return this.#next(liftSync, middleware);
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

  awaited(): IAsyncYielded<Awaited<T>> {
    return new AsyncYielded<Awaited<T>>(
      this.generator,
      syncToAwaited(this.generator),
      this.signal,
    );
  }

  reversed() {
    return this.#next(reversedSync);
  }

  sorted(...args: Parameters<IYielded<T>["sorted"]>) {
    return this.#next(sortedSync, ...args);
  }

  parallel(count: number): IParallelYielded<Awaited<T>> {
    count = toParallelCount(count);
    return new ParallelYielded<Awaited<T>>(
      this.generator,
      parallel(this.generator, count),
      count,
      this.signal,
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
