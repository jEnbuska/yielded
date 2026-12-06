import type { IMaybeAsync } from "../general/types.ts";
import type { IFlatMapSource } from "../generators/apply/flatMap.ts";
import { batchAsync } from "../generators/apply/batch.ts";
import { dropAsync } from "../generators/apply/drop.ts";
import { dropLastAsync } from "../generators/apply/dropLast.ts";
import { filterAsync } from "../generators/apply/filter.ts";
import { flatAsync } from "../generators/apply/flat.ts";
import { flatMapAsync } from "../generators/apply/flatMap.ts";
import { mapAsync } from "../generators/apply/map.ts";
import { mapPairwiseAsync } from "../generators/apply/mapPairwise.ts";
import { parallelAsync } from "../generators/apply/parallel.ts";
import { takeAsync } from "../generators/apply/take.ts";
import { takeWhileAsync } from "../generators/apply/takeWhile.ts";
import { tapAsync } from "../generators/apply/tap.ts";
import { untilAbortedAsync } from "../generators/apply/utils/untilAbortedAsync.ts";
import type { IYieldedAsyncGenerator } from "../generators/async/types.ts";
import type { PipeSignal } from "../general/PipeSignal.ts";
import { toCount, toParallelCount } from "../general/utils/count.ts";
import { ParallelYielded } from "../parallel/ParallelYielded.ts";
import type { IParallelYielded } from "../parallel/types.ts";
import { AsyncYieldedResolver } from "../resolvers/async/AsyncYieldedResolver.ts";
import { close } from "../resolvers/ResolversDisposableParent.ts";
import type { IAsyncYielded } from "./types.ts";

export class AsyncYielded<T>
  extends AsyncYieldedResolver<T>
  implements IAsyncYielded<T>
{
  public constructor(generator: IYieldedAsyncGenerator<T>, signal: PipeSignal) {
    super(generator, signal);
    // The step closes once the pipeline's signal aborts, also while the step
    // after it waits on a callback that never settles (#269): waiting at a
    // `yield`, it closes at once, and closes what it reads in turn.
    signal.promise.catch(() => close(generator));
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

  /**
   * `#next`, for an operator that checks the pipeline's signal itself,
   * beyond its input: it gets the signal right after its input.
   */
  #nextWithSignal<TNext, TArgs extends any[]>(
    next: (
      generator: IYieldedAsyncGenerator<T>,
      signal: PipeSignal,
      ...args: TArgs
    ) => IYieldedAsyncGenerator<TNext>,
    ...args: TArgs
  ) {
    return new AsyncYielded<TNext>(
      next(this.generator, this.signal, ...args),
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
    return this.#nextWithSignal(flatMapAsync, callback);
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
      parallelAsync(this.generator, parallelCount, this.signal),
      parallelCount,
      this.signal,
    );
  }

  mapPairwise<TOut>(mapper: (previous: T, next: T) => IMaybeAsync<TOut>) {
    return this.#nextUntilAborted(mapPairwiseAsync, mapper);
  }
}
