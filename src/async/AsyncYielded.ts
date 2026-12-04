import type { IMaybeAsync, IYieldedSignalOptions } from "../general/types.ts";
import type { IFlatMapSource } from "../generators/apply/flatMap.ts";
import { batchAsync } from "../generators/apply/batch.ts";
import { chunkByAsync } from "../generators/apply/chunkBy.ts";
import { dropAsync } from "../generators/apply/drop.ts";
import { dropLastAsync } from "../generators/apply/dropLast.ts";
import { filterAsync } from "../generators/apply/filter.ts";
import { flatAsync } from "../generators/apply/flat.ts";
import { flatMapAsync } from "../generators/apply/flatMap.ts";
import { liftAsync } from "../generators/apply/lift.ts";
import { mapAsync } from "../generators/apply/map.ts";
import { mapPairwiseAsync } from "../generators/apply/mapPairwise.ts";
import { parallel } from "../generators/apply/parallel.ts";
import { reversedAsync } from "../generators/apply/reversed.ts";
import { sortedAsync } from "../generators/apply/sorted.ts";
import { takeAsync } from "../generators/apply/take.ts";
import { takeLastAsync } from "../generators/apply/takeLast.ts";
import { takeWhileAsync } from "../generators/apply/takeWhile.ts";
import { tapAsync } from "../generators/apply/tap.ts";
import { untilAbortedAsync } from "../generators/apply/utils/untilAborted.ts";
import type { IYieldedAsyncGenerator } from "../generators/async/types.ts";
import type {
  IYieldedSignalHolder,
  IYieldedSource,
} from "../generators/source.ts";
import { toCount, toParallelCount } from "../general/utils/count.ts";
import { ParallelYielded } from "../parallel/ParallelYielded.ts";
import type { IParallelYielded } from "../parallel/types.ts";
import { AsyncYieldedResolver } from "../resolvers/async/AsyncYieldedResolver.ts";
import type { IAsyncYielded } from "./types.ts";

export class AsyncYielded<T>
  extends AsyncYieldedResolver<T>
  implements IAsyncYielded<T>
{
  public constructor(
    generator: IYieldedAsyncGenerator<T>,
    source?: IYieldedSource,
  ) {
    super(generator, source);
  }

  #next<TNext, TArgs extends any[]>(
    next: (
      generator: IYieldedAsyncGenerator<T>,
      ...args: TArgs
    ) => IYieldedAsyncGenerator<TNext>,
    ...args: TArgs
  ) {
    return new AsyncYielded<TNext>(next(this.generator, ...args), this.source);
  }

  /**
   * `#next`, for an operator whose input stops at the abort of the
   * pipeline's signal: it gets its input through `untilAbortedAsync`, which
   * reads the signal once the operator starts reading, since a `parallel()`
   * after it may give the signal. A step that was waiting when the signal
   * aborted, or that a `parallel(n)` after it pulls again, then calls no
   * callback and reads nothing more.
   */
  #nextUntilAborted<TNext, TArgs extends any[]>(
    next: (
      generator: AsyncIterable<T>,
      ...args: TArgs
    ) => IYieldedAsyncGenerator<TNext>,
    ...args: TArgs
  ) {
    return new AsyncYielded<TNext>(
      next(untilAbortedAsync(this.generator, this.source), ...args),
      this.source,
    );
  }

  /**
   * `#next`, for an operator that checks the pipeline's signal itself,
   * beyond its input: it gets the pipeline's source first, and reads the
   * signal from it when it runs, since a `parallel()` after it may give the
   * signal.
   */
  #nextWithSignal<TNext, TArgs extends any[]>(
    next: (
      pipeline: IYieldedSignalHolder | undefined,
      generator: IYieldedAsyncGenerator<T>,
      ...args: TArgs
    ) => IYieldedAsyncGenerator<TNext>,
    ...args: TArgs
  ) {
    return new AsyncYielded<TNext>(
      next(this.source, this.generator, ...args),
      this.source,
    );
  }

  batch(...args: Parameters<IAsyncYielded<T>["batch"]>) {
    return this.#nextUntilAborted(batchAsync, ...args);
  }

  chunkBy(...args: Parameters<IAsyncYielded<T>["chunkBy"]>) {
    return this.#nextUntilAborted(chunkByAsync, ...args);
  }

  filter<TOut extends T>(
    fn: (next: T, index: number) => next is TOut,
  ): AsyncYielded<TOut>;

  filter(fn: (next: T, index: number) => any): AsyncYielded<T>;

  filter(...args: unknown[]) {
    // @ts-expect-error
    return this.#nextUntilAborted(filterAsync, ...args);
  }

  flat<Depth extends number = 1>(
    depth?: Depth,
  ): AsyncYielded<Awaited<FlatArray<T[], Depth>>> {
    return this.#next(flatAsync, depth);
  }

  flatMap<TOut>(
    callback: (
      value: T,
      index: number,
    ) => IMaybeAsync<IFlatMapSource<TOut, "async">>,
  ) {
    return this.#nextWithSignal(flatMapAsync, callback);
  }

  lift<TOut = never>(
    middleware: (
      generator: IYieldedAsyncGenerator<T>,
      signal: AbortSignal | undefined,
    ) => AsyncGenerator<TOut>,
  ) {
    return this.#nextWithSignal(liftAsync, middleware);
  }

  map<TOut>(mapper: (next: T, index: number) => IMaybeAsync<TOut>) {
    return this.#nextUntilAborted(mapAsync, mapper);
  }

  drop(count: number) {
    count = toCount("drop", count);
    return this.#next(dropAsync, count);
  }

  dropLast(count: number) {
    count = toCount("dropLast", count);
    return this.#next(dropLastAsync, count);
  }

  take(count: number) {
    count = toCount("take", count);
    return this.#next(takeAsync, count);
  }

  takeLast(count: number) {
    count = toCount("takeLast", count);
    return this.#next(takeLastAsync, count);
  }

  takeWhile(...args: Parameters<IAsyncYielded<T>["takeWhile"]>) {
    return this.#nextUntilAborted(takeWhileAsync, ...args);
  }

  tap(...args: Parameters<IAsyncYielded<T>["tap"]>) {
    return this.#nextUntilAborted(tapAsync, ...args);
  }

  reversed() {
    return this.#next(reversedAsync);
  }

  sorted(...args: Parameters<IAsyncYielded<T>["sorted"]>) {
    return this.#nextWithSignal(sortedAsync, ...args);
  }

  parallel(
    parallelCount: number,
    options?: IYieldedSignalOptions,
  ): IParallelYielded<Awaited<T>> {
    parallelCount = toParallelCount(parallelCount);
    this.source?.setSignal(options?.signal, "parallel");
    return new ParallelYielded<Awaited<T>>(
      parallel(this.source, this.generator, parallelCount),
      parallelCount,
      this.source,
    );
  }

  mapPairwise<TOut>(mapper: (previous: T, next: T) => IMaybeAsync<TOut>) {
    return this.#nextUntilAborted(mapPairwiseAsync, mapper);
  }
}
