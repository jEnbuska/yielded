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
import { parallelAsync } from "../generators/apply/parallel.ts";
import { reversedAsync } from "../generators/apply/reversed.ts";
import { sortedAsync } from "../generators/apply/sorted.ts";
import { takeAsync } from "../generators/apply/take.ts";
import { takeLastAsync } from "../generators/apply/takeLast.ts";
import { takeWhileAsync } from "../generators/apply/takeWhile.ts";
import { tapAsync } from "../generators/apply/tap.ts";
import type { IYieldedAsyncGenerator } from "../generators/async/types.ts";
import type {
  IYieldedSignalHolder,
  IPipelineSource,
} from "../generators/source.ts";
import type { IStoppable, IYieldedSource } from "../generators/step.ts";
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
    source?: IPipelineSource,
    before?: IStoppable,
  ) {
    super(generator, source, before);
  }

  /**
   * The step after this one: `next` gets this step to read, which stops at
   * once when the pipeline is returned (src/STOPPING.md), then `args`.
   */
  #next<TNext, TArgs extends any[]>(
    next: (
      step: IYieldedSource<true, T>,
      ...args: TArgs
    ) => IYieldedAsyncGenerator<TNext>,
    ...args: TArgs
  ) {
    return new AsyncYielded<TNext>(
      next(this.step, ...args),
      this.source,
      this.step,
    );
  }

  /** `#next`, for a step that also reads the pipeline's signal. */
  #nextWithPipeline<TNext, TArgs extends any[]>(
    next: (
      step: IYieldedSource<true, T>,
      ...args: [...TArgs, IYieldedSignalHolder | undefined]
    ) => IYieldedAsyncGenerator<TNext>,
    ...args: TArgs
  ) {
    return new AsyncYielded<TNext>(
      next(this.step, ...args, this.source),
      this.source,
      this.step,
    );
  }

  batch(...args: Parameters<IAsyncYielded<T>["batch"]>) {
    return this.#next(batchAsync, ...args);
  }

  chunkBy(...args: Parameters<IAsyncYielded<T>["chunkBy"]>) {
    return this.#next(chunkByAsync, ...args);
  }

  filter<TOut extends T>(
    fn: (next: T, index: number) => next is TOut,
  ): AsyncYielded<TOut>;

  filter(fn: (next: T, index: number) => any): AsyncYielded<T>;

  filter(...args: unknown[]) {
    // @ts-expect-error
    return this.#next(filterAsync, ...args);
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
    return this.#nextWithPipeline(flatMapAsync, callback);
  }

  lift<TOut = never>(
    middleware: (
      generator: IYieldedAsyncGenerator<T>,
      signal: AbortSignal | undefined,
    ) => AsyncGenerator<TOut>,
  ) {
    return this.#nextWithPipeline(liftAsync, middleware);
  }

  map<TOut>(mapper: (next: T, index: number) => IMaybeAsync<TOut>) {
    return this.#next(mapAsync, mapper);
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
    return this.#next(takeWhileAsync, ...args);
  }

  tap(...args: Parameters<IAsyncYielded<T>["tap"]>) {
    return this.#next(tapAsync, ...args);
  }

  reversed() {
    return this.#next(reversedAsync);
  }

  sorted(compareFn?: (a: T, b: T) => number) {
    return this.#next(sortedAsync, compareFn);
  }

  parallel(
    parallelCount: number,
    options?: IYieldedSignalOptions,
  ): IParallelYielded<Awaited<T>> {
    parallelCount = toParallelCount(parallelCount);
    this.source?.setSignal(options?.signal, "parallel");
    // It reads the steps before it ahead, so they can be returned while a
    // read of them is under way.
    this.source?.readAhead();
    return new ParallelYielded<Awaited<T>>(
      parallelAsync(this.step, parallelCount),
      parallelCount,
      this.source,
    );
  }

  mapPairwise<TOut>(mapper: (previous: T, next: T) => IMaybeAsync<TOut>) {
    return this.#next(mapPairwiseAsync, mapper);
  }
}
