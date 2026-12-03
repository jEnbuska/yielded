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
import type { IYieldedGenerator } from "../generators/types.ts";
import {
  type IDisposableParent,
  ResolversDisposableParent,
} from "../resolvers/ResolversDisposableParent.ts";
import { toCount, toParallelCount } from "../general/utils/count.ts";
import { ParallelYielded } from "../parallel/ParallelYielded.ts";
import type { IParallelYielded } from "../parallel/types.ts";
import { YieldedResolver } from "../resolvers/sync/YieldedResolver.ts";
import type { IYielded } from "./types.ts";

/**
 * A pipeline's source. Before it reads the next item, it throws the signal's
 * reason if the signal has aborted, which closes every step on its way to the
 * resolver. In the sync flow, that's the only abort check while the pipeline
 * runs (see SyncResolversDisposableParent).
 */
function* abortableSource<T>(
  iterable: Iterable<T>,
  signal: AbortSignal | undefined,
  onStart: () => void,
): IYieldedSyncGenerator<T> {
  onStart();
  for (const next of iterable) {
    yield next;
    signal?.throwIfAborted();
  }
}

/** The async flow's `abortableSource`. */
async function* abortableAsyncSource<T>(
  iterable: AsyncIterable<T>,
  signal: AbortSignal | undefined,
  onStart: () => void,
): AsyncGenerator<T, void, undefined> {
  onStart();
  for await (const next of iterable) {
    yield next;
    signal?.throwIfAborted();
  }
}

/**
 * The chain's first step, before the source wrapper above: if the source is
 * an iterator itself (a generator object, say), it closes it when the
 * pipeline is disposed before the wrapper started. A generator that hasn't
 * started doesn't close what it wraps when it's returned; once it has, its
 * own loop closes the source.
 */
function sourceParent(iterable: any): {
  parent: IDisposableParent;
  onStart: () => void;
} {
  let started = false;
  const onStart = () => {
    started = true;
  };
  if (typeof iterable.next !== "function")
    return { parent: undefined, onStart };
  const closeUnread = {
    return: () => (started ? undefined : iterable.return?.()),
  };
  return {
    parent: new ResolversDisposableParent(undefined, closeUnread as any),
    onStart,
  };
}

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
   * operator, `awaited()` and `parallel(n)` after `from` carries it. If it
   * aborts before the resolver settles, the resolver throws the signal's
   * `reason`, as `fetch` does (an `AbortError` `DOMException`, unless
   * `abort(reason)` was given one), and every step of the pipeline is closed,
   * the source included (its `finally` blocks run). The sync flow stops
   * before it reads the next item; the async and parallel flows reject right
   * away. A signal that is already aborted when the resolver starts throws
   * before anything is read. Iterating with `for...of` or `for await` throws
   * the same way. Once the resolver settles, the pipeline no longer listens to
   * the signal. The signal isn't passed to the callbacks.
   *
   * @example
   * Yielded<number>.from([1,2,3])
   * @example
   * ```ts
   * const controller = new AbortController();
   * try {
   *   Yielded.from([1, 2, 3, 4, 5], { signal: controller.signal })
   *     .map((n) => n * 10)
   *     .forEach((n) => {
   *       if (n === 20) controller.abort();
   *     }); // sees 10 and 20, then throws
   * } catch (error) {
   *   error === controller.signal.reason; // true: an AbortError
   * }
   * ```
   * */
  static from<T>(
    iterable: Iterable<T, unknown, unknown>,
    options?: IYieldedFromOptions,
  ): IYielded<T>;

  /** Creates AsyncYielded from a Promise of an array
   *
   * `options.signal` is an `AbortSignal` for the whole pipeline: every
   * operator, `awaited()` and `parallel(n)` after `from` carries it. If it
   * aborts before the resolver settles, the resolver throws the signal's
   * `reason`, as `fetch` does (an `AbortError` `DOMException`, unless
   * `abort(reason)` was given one), and every step of the pipeline is closed,
   * the source included (its `finally` blocks run). The sync flow stops
   * before it reads the next item; the async and parallel flows reject right
   * away. A signal that is already aborted when the resolver starts throws
   * before anything is read. Iterating with `for...of` or `for await` throws
   * the same way. Once the resolver settles, the pipeline no longer listens to
   * the signal. The signal isn't passed to the callbacks.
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
   * operator, `awaited()` and `parallel(n)` after `from` carries it. If it
   * aborts before the resolver settles, the resolver throws the signal's
   * `reason`, as `fetch` does (an `AbortError` `DOMException`, unless
   * `abort(reason)` was given one), and every step of the pipeline is closed,
   * the source included (its `finally` blocks run). The sync flow stops
   * before it reads the next item; the async and parallel flows reject right
   * away. A signal that is already aborted when the resolver starts throws
   * before anything is read. Iterating with `for...of` or `for await` throws
   * the same way. Once the resolver settles, the pipeline no longer listens to
   * the signal. The signal isn't passed to the callbacks.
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
   * // controller.abort() rejects it with controller.signal.reason, and closes
   * // the pipeline, the source included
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
      const { parent, onStart } = sourceParent(iterable);
      return new AsyncYielded<unknown>(
        parent,
        abortableAsyncSource(iterable, signal, onStart),
        signal,
      ) as any;
    }
    const { parent, onStart } = sourceParent(iterable);
    return new Yielded<unknown>(
      parent,
      abortableSource(iterable, signal, onStart),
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
    return new Yielded<TNext>(this, next(this.generator, ...args), this.signal);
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
      this,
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
      this,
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
