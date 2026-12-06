import type { IMaybeAsync } from "../../general/types.ts";
import { toCount } from "../../general/utils/count.ts";
import { assertIsValidParallel } from "../../general/utils/parallel.ts";
import { parallelToAwaited } from "../../generators/apply/awaited.ts";
import type { IYieldedParallelGenerator } from "../../generators/parallel/types.ts";
import type { PipelineSignal } from "../../general/PipelineSignal.ts";
import { consumeParallel } from "../apply/consume.ts";
import { countParallel } from "../apply/count.ts";
import { everyParallel } from "../apply/every.ts";
import { findParallel } from "../apply/find.ts";
import { firstParallel } from "../apply/first.ts";
import { forEachParallel } from "../apply/forEach.ts";
import { groupByParallel } from "../apply/groupBy.ts";
import { lastParallel } from "../apply/last.ts";
import { maxByParallel } from "../apply/maxBy.ts";
import { minByParallel } from "../apply/minBy.ts";
import { reduceParallel } from "../apply/reduce.ts";
import { someParallel } from "../apply/some.ts";
import { sumByParallel } from "../apply/sumBy.ts";
import { toArrayParallel } from "../apply/toArray.ts";
import { toLastParallel } from "../apply/toLast.ts";
import { toReversedParallel } from "../apply/toReversed.ts";
import { toSetParallel } from "../apply/toSet.ts";
import { toSortedParallel } from "../apply/toSorted.ts";
import { toSortedIncrementallyParallel } from "../apply/toSortedIncrementally.ts";
import type { IAsyncYieldedResolver } from "../async/types.ts";
import type { IYieldedResolver } from "../sync/types.ts";
import {
  type IParallelResolverSubConfig,
  ParallelGeneratorResolver,
} from "./ParallelGeneratorResolver.ts";
import { ParallelResolversDisposableParent } from "./ParallelResolversDisposableParent.ts";
import type { IParallelYieldedResolver } from "./types.ts";

export class ParallelYieldedResolver<T>
  extends ParallelResolversDisposableParent<T>
  implements IParallelYieldedResolver<T>
{
  protected readonly parallelCount: number;

  protected constructor(
    generator: IYieldedParallelGenerator<T>,
    parallelCount: number,
    signal: PipelineSignal,
  ) {
    super(generator, signal);
    assertIsValidParallel(parallelCount);
    this.parallelCount = parallelCount;
  }

  [Symbol.asyncIterator]() {
    return this.iterate(parallelToAwaited(this.generator, this.parallelCount));
  }

  #apply<TReturn, TArgs extends any[]>(
    cb: (...args: TArgs) => IParallelResolverSubConfig<T, TReturn>,
    ...args: TArgs
  ): Promise<TReturn> {
    return this.resolve((generator) =>
      ParallelGeneratorResolver.run({
        generator,
        parallelCount: this.parallelCount,
        signal: this.signal,
        ...cb(...args),
      }),
    );
  }

  forEach(...args: Parameters<IAsyncYieldedResolver<T>["forEach"]>) {
    return this.#apply(forEachParallel, ...args);
  }

  reduce<TOut>(
    reducer: (acc: TOut, next: T, index: number) => IMaybeAsync<TOut>,
    initialValue: TOut,
  ): Promise<TOut>;

  reduce(reducer: (acc: T, next: T, index: number) => T): Promise<T>;

  reduce(...args: unknown[]) {
    // @ts-expect-error
    return this.#apply(reduceParallel, this.signal, ...args);
  }

  toArray() {
    return this.#apply(toArrayParallel<T>);
  }

  toSet() {
    return this.#apply(toSetParallel<T>);
  }

  every(...args: Parameters<IAsyncYieldedResolver<T>["every"]>) {
    return this.#apply(everyParallel, ...args);
  }

  find<TOut extends T>(
    predicate: (next: T) => next is TOut,
  ): Promise<TOut | undefined>;

  find(predicate: (next: T) => unknown): Promise<T | undefined>;

  find(...args: Parameters<IAsyncYieldedResolver<T>["find"]>) {
    // @ts-expect-error
    return this.#apply(findParallel, ...args);
  }

  some(...args: Parameters<IAsyncYieldedResolver<T>["some"]>) {
    return this.#apply(someParallel, ...args);
  }

  toSorted(...args: Parameters<IYieldedResolver<T>["toSorted"]>) {
    return this.#apply(toSortedParallel, ...args);
  }

  toSortedIncrementally(
    compare?: (previous: T, next: T) => IMaybeAsync<number>,
  ): Promise<T[]> {
    return this.#apply(toSortedIncrementallyParallel, this.signal, compare);
  }

  toReversed() {
    return this.#apply(toReversedParallel<T>);
  }

  minBy(selector: (next: T, index: number) => IMaybeAsync<number>): Promise<T>;

  minBy<TDefault>(
    selector: (next: T, index: number) => IMaybeAsync<number>,
    defaultValue: TDefault,
  ): Promise<T | TDefault>;

  minBy(...args: unknown[]) {
    // @ts-ignore
    return this.#apply(minByParallel<T>, ...args);
  }

  maxBy(selector: (next: T, index: number) => IMaybeAsync<number>): Promise<T>;

  maxBy<TDefault>(
    selector: (next: T, index: number) => IMaybeAsync<number>,
    defaultValue: TDefault,
  ): Promise<T | TDefault>;

  maxBy(...args: unknown[]) {
    // @ts-ignore
    return this.#apply(maxByParallel, ...args);
  }

  sumBy(...args: Parameters<IAsyncYieldedResolver<T>["sumBy"]>) {
    return this.#apply(sumByParallel, ...args);
  }

  count(...args: Parameters<IAsyncYieldedResolver<T>["count"]>) {
    return this.#apply(countParallel, ...args);
  }

  groupBy<TKey extends PropertyKey, const TGroups extends PropertyKey>(
    keySelector: (next: T, index: number) => Promise<TKey> | TKey,
    groups: TGroups[],
  ): Promise<
    Record<TGroups, T[]> & Partial<Record<Exclude<TKey, TGroups>, T[]>>
  >;

  groupBy<TKey extends PropertyKey>(
    keySelector: (next: T, index: number) => Promise<TKey> | TKey,
    groups?: undefined,
  ): Promise<Partial<Record<TKey, T[]>>>;

  groupBy(...args: unknown[]) {
    // @ts-expect-error
    return this.#apply(groupByParallel, ...args);
  }

  consume() {
    return this.#apply(consumeParallel);
  }

  first<TDefault>(defaultValue: TDefault): Promise<T | TDefault>;

  first(): Promise<T | undefined>;

  first(...args: unknown[]) {
    // @ts-ignore
    return this.#apply(firstParallel, ...args);
  }

  last<TDefault>(defaultValue: TDefault): Promise<T | TDefault>;

  last(): Promise<T | undefined>;

  last(...args: unknown[]) {
    // @ts-ignore
    return this.#apply(lastParallel, ...args);
  }

  toLast(count: number): Promise<T[]> {
    count = toCount("toLast", count);
    // The parallel resolver starts reading as soon as it runs, so a count
    // of 0 resolves without it, closing the pipeline unread.
    if (count === 0) return this.resolve(async () => []);
    return this.#apply(toLastParallel<T>, count);
  }
}
