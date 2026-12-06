import { AsyncYielded } from "../async/AsyncYielded.ts";
import type { IAsyncYielded } from "../async/types.ts";
import type { IMaybeAsync } from "../general/types.ts";
import type { IFlatMapSource } from "../generators/apply/flatMap.ts";
import { toCount, toParallelCount } from "../general/utils/count.ts";
import { parallelToAwaited } from "../generators/apply/awaited.ts";
import { dropParallel } from "../generators/apply/drop.ts";
import { dropLastParallel } from "../generators/apply/dropLast.ts";
import { filterParallel } from "../generators/apply/filter.ts";
import { flatParallel } from "../generators/apply/flat.ts";
import { flatMapParallel } from "../generators/apply/flatMap.ts";
import { mapParallel } from "../generators/apply/map.ts";
import { mapPairwiseParallel } from "../generators/apply/mapPairwise.ts";
import { parallelUpdate } from "../generators/apply/parallel.ts";
import { takeParallel } from "../generators/apply/take.ts";
import { tapParallel } from "../generators/apply/tap.ts";
import { getEmptyAsyncGenerator } from "../generators/apply/utils/take.ts";
import { ParallelGenerator } from "../generators/parallel/ParallelGenerator.ts";
import type {
  IParallelGeneratorSubConfig,
  IYieldedParallelGenerator,
} from "../generators/parallel/types.ts";
import type { PipelineSignal } from "../general/PipelineSignal.ts";
import { ParallelYieldedResolver } from "../resolvers/parallel/ParallelYieldedResolver.ts";
import type { IParallelYielded } from "./types.ts";

export class ParallelYielded<T>
  extends ParallelYieldedResolver<T>
  implements IParallelYielded<T>
{
  public constructor(
    generator: IYieldedParallelGenerator<T>,
    parallelCount: number,
    signal: PipelineSignal,
  ) {
    super(generator, parallelCount, signal);
  }

  #next<TNext, TArgs extends any[]>(
    next: (...args: TArgs) => IParallelGeneratorSubConfig<T, TNext>,
    ...args: TArgs
  ): IParallelYielded<TNext> {
    const nextGenerator = ParallelGenerator.create({
      generator: this.generator,
      parallelCount: this.parallelCount,
      signal: this.signal,
      ...next(...args),
    });
    return new ParallelYielded<TNext>(
      nextGenerator,
      this.parallelCount,
      this.signal,
    );
  }

  filter<TOut extends T>(fn: (next: T) => next is TOut): IParallelYielded<T>;

  filter(fn: (next: T) => any): IParallelYielded<T>;

  filter(...args: unknown[]) {
    // @ts-expect-error
    return this.#next(filterParallel, ...args);
  }

  flat<Depth extends number = 1>(depth?: Depth) {
    return this.#next(flatParallel<T, Depth>, depth);
  }

  flatMap<TOut>(
    callback: (
      value: T,
      index: number,
    ) => IMaybeAsync<IFlatMapSource<TOut, "parallel">>,
  ) {
    return this.#next(flatMapParallel, this.signal, callback);
  }

  map<TOut>(mapper: (next: T, index: number) => IMaybeAsync<TOut>) {
    return this.#next(mapParallel, mapper);
  }

  drop(count: number) {
    count = toCount("drop", count);
    return this.#next(dropParallel<T>, count);
  }

  dropLast(count: number) {
    count = toCount("dropLast", count);
    return this.#next(dropLastParallel<T>, count);
  }

  take(count: number): IParallelYielded<T> {
    count = toCount("take", count);
    if (count) {
      // The steps after `take` get a proxy of the signal, so that `take`
      // stopping the steps before it leaves them alone.
      const proxy = this.signal.proxy();
      const nextGenerator = ParallelGenerator.create({
        generator: this.generator,
        parallelCount: this.parallelCount,
        signal: proxy,
        ...takeParallel<T>(this.signal, count),
      });
      return new ParallelYielded<T>(nextGenerator, this.parallelCount, proxy);
    }
    return new ParallelYielded(
      getEmptyAsyncGenerator<T>(),
      this.parallelCount,
      this.signal,
    );
  }

  tap(...args: Parameters<IAsyncYielded<T>["tap"]>) {
    return this.#next(tapParallel, ...args);
  }

  awaited(): IAsyncYielded<Awaited<T>> {
    return new AsyncYielded<Awaited<T>>(
      parallelToAwaited(this.generator, this.parallelCount),
      this.signal,
    );
  }

  parallel(parallelCount: number): IParallelYielded<Awaited<T>> {
    parallelCount = toParallelCount(parallelCount);
    return new ParallelYielded(
      parallelUpdate(
        this.generator,
        this.signal,
        this.parallelCount,
        parallelCount,
      ),
      parallelCount,
      this.signal,
    );
  }

  mapPairwise<TOut>(mapper: (previous: T, next: T) => IMaybeAsync<TOut>) {
    return this.#next(mapPairwiseParallel, mapper);
  }
}
