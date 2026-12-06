import type { IMaybeAsync } from "../types.ts";
import type { IFlatMapSource } from "../../operators/flatMap/index.ts";
import { batchAsync } from "../../operators/batch/index.ts";
import { dropAsync } from "../../operators/drop/index.ts";
import { dropLastAsync } from "../../operators/dropLast/index.ts";
import { filterAsync } from "../../operators/filter/index.ts";
import { flatAsync } from "../../operators/flat/index.ts";
import { flatMapAsync } from "../../operators/flatMap/index.ts";
import { mapAsync } from "../../operators/map/index.ts";
import { mapPairwiseAsync } from "../../operators/mapPairwise/index.ts";
import { parallelAsync } from "../../operators/parallel/index.ts";
import { takeAsync } from "../../operators/take/index.ts";
import { takeWhileAsync } from "../../operators/takeWhile/index.ts";
import { tapAsync } from "../../operators/tap/index.ts";
import { untilAbortedAsync } from "../../operators/utils/untilAbortedAsync.ts";
import type { IYieldedAsyncGenerator } from "./generatorTypes.ts";
import type { PipelineSignal } from "../../pipeline/PipelineSignal.ts";
import { toCount, toParallelCount } from "../../utils/count.ts";
import { ParallelYielded } from "../parallel/ParallelYielded.ts";
import type { IParallelYielded } from "../parallel/types.ts";
import { AsyncYieldedResolver } from "./AsyncYieldedResolver.ts";
import type { IAsyncYielded } from "./types.ts";

export class AsyncYielded<T>
  extends AsyncYieldedResolver<T>
  implements IAsyncYielded<T>
{
  public constructor(
    generator: IYieldedAsyncGenerator<T>,
    signal: PipelineSignal,
  ) {
    super(generator, signal);
  }

  #next<TNext, TArgs extends any[]>(
    next: (
      generator: IYieldedAsyncGenerator<T>,
      ...args: TArgs
    ) => IYieldedAsyncGenerator<TNext>,
    ...args: TArgs
  ) {
    return new AsyncYielded<TNext>(next(this.generator, ...args), this.signal);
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
      next(untilAbortedAsync(this.generator, this.signal), ...args),
      this.signal,
    );
  }

  batch(...args: Parameters<IAsyncYielded<T>["batch"]>) {
    return this.#nextUntilAborted(batchAsync, ...args);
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
    return this.#next(flatMapAsync, this.signal, callback);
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

  takeWhile(...args: Parameters<IAsyncYielded<T>["takeWhile"]>) {
    return this.#nextUntilAborted(takeWhileAsync, ...args);
  }

  tap(...args: Parameters<IAsyncYielded<T>["tap"]>) {
    return this.#nextUntilAborted(tapAsync, ...args);
  }

  parallel(parallelCount: number): IParallelYielded<Awaited<T>> {
    parallelCount = toParallelCount(parallelCount);
    return new ParallelYielded<Awaited<T>>(
      parallelAsync(this.generator, this.signal, parallelCount),
      parallelCount,
      this.signal,
    );
  }

  mapPairwise<TOut>(mapper: (previous: T, next: T) => IMaybeAsync<TOut>) {
    return this.#nextUntilAborted(mapPairwiseAsync, mapper);
  }
}
