import type { IMaybeAsync } from "../types.ts";
import { toCount } from "../../utils/count.ts";
import type { IYieldedAsyncGenerator } from "./generatorTypes.ts";
import type { PipelineSignal } from "../../pipeline/PipelineSignal.ts";
import { consumeAsync } from "../../resolvers/consume/index.ts";
import { countAsync } from "../../resolvers/count/index.ts";
import { everyAsync } from "../../resolvers/every/index.ts";
import { findAsync } from "../../resolvers/find/index.ts";
import { firstAsync } from "../../resolvers/first/index.ts";
import { forEachAsync } from "../../resolvers/forEach/index.ts";
import { groupByAsync } from "../../resolvers/groupBy/index.ts";
import { lastAsync } from "../../resolvers/last/index.ts";
import { maxByAsync } from "../../resolvers/maxBy/index.ts";
import { minByAsync } from "../../resolvers/minBy/index.ts";
import { reduceAsync } from "../../resolvers/reduce/index.ts";
import { someAsync } from "../../resolvers/some/index.ts";
import { sumByAsync } from "../../resolvers/sumBy/index.ts";
import { toArrayAsync } from "../../resolvers/toArray/index.ts";
import { toLastAsync } from "../../resolvers/toLast/index.ts";
import { toReversedAsync } from "../../resolvers/toReversed/index.ts";
import { toSetAsync } from "../../resolvers/toSet/index.ts";
import { toSortedAsync } from "../../resolvers/toSorted/index.ts";
import { toSortedIncrementallyAsync } from "../../resolvers/toSortedIncrementally/index.ts";
import type { IYieldedResolver } from "../sync/resolverTypes.ts";
import { AsyncPipelineRunner } from "./AsyncPipelineRunner.ts";
import type { IAsyncYieldedResolver } from "./resolverTypes.ts";

export class AsyncYieldedResolver<T>
  extends AsyncPipelineRunner<T>
  implements IAsyncYieldedResolver<T>
{
  protected constructor(
    generator: IYieldedAsyncGenerator<T>,
    signal: PipelineSignal,
  ) {
    super(generator, signal);
  }

  [Symbol.asyncIterator]() {
    return this.iterate();
  }

  next() {
    return this.pull();
  }

  async return() {
    try {
      return await this.generator.return();
    } finally {
      this.dispose();
    }
  }

  async throw(error: any) {
    try {
      return await this.generator.throw(error);
    } finally {
      this.dispose();
    }
  }

  forEach(...args: Parameters<IAsyncYieldedResolver<T>["forEach"]>) {
    return this.resolve(forEachAsync, ...args);
  }

  reduce<TOut>(
    reducer: (acc: TOut, next: T, index: number) => IMaybeAsync<TOut>,
    initialValue: TOut,
  ): Promise<TOut>;

  reduce(reducer: (acc: T, next: T, index: number) => T): Promise<T>;

  reduce(...args: unknown[]) {
    // @ts-expect-error
    return this.resolve(reduceAsync, ...args);
  }

  toArray() {
    return this.resolve(toArrayAsync);
  }

  toSet() {
    return this.resolve(toSetAsync);
  }

  every(...args: Parameters<IAsyncYieldedResolver<T>["every"]>) {
    return this.resolve(everyAsync, ...args);
  }

  find<TOut extends T>(
    predicate: (next: T, index: number) => next is TOut,
  ): Promise<TOut | undefined>;

  find(predicate: (next: T, index: number) => unknown): Promise<T | undefined>;

  find(...args: unknown[]) {
    // @ts-expect-error
    return this.resolve(findAsync, ...args);
  }

  some(...args: Parameters<IAsyncYieldedResolver<T>["some"]>) {
    return this.resolve(someAsync, ...args);
  }

  toSorted(...args: Parameters<IYieldedResolver<T>["toSorted"]>) {
    return this.resolve(toSortedAsync, ...args);
  }

  toSortedIncrementally(
    compare?: (previous: T, next: T) => IMaybeAsync<number>,
  ): Promise<T[]> {
    return this.resolve(toSortedIncrementallyAsync, this.signal, compare);
  }

  toReversed() {
    return this.resolve(toReversedAsync);
  }

  minBy(selector: (next: T, index: number) => IMaybeAsync<number>): Promise<T>;

  minBy<TDefault>(
    selector: (next: T, index: number) => IMaybeAsync<number>,
    defaultValue: TDefault,
  ): Promise<T | TDefault>;

  minBy(...args: unknown[]) {
    // @ts-ignore
    return this.resolve(minByAsync, ...args);
  }

  maxBy(selector: (next: T, index: number) => IMaybeAsync<number>): Promise<T>;

  maxBy<TDefault>(
    selector: (next: T, index: number) => IMaybeAsync<number>,
    defaultValue: TDefault,
  ): Promise<T | TDefault>;

  maxBy(...args: unknown[]) {
    // @ts-ignore
    return this.resolve(maxByAsync, ...args);
  }

  sumBy(...args: Parameters<IAsyncYieldedResolver<T>["sumBy"]>) {
    return this.resolve(sumByAsync, ...args);
  }

  count(...args: Parameters<IAsyncYieldedResolver<T>["count"]>) {
    return this.resolve(countAsync, ...args);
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

  groupBy(...args: unknown[]): any {
    // @ts-expect-error
    return this.resolve(groupByAsync, ...args);
  }

  consume() {
    return this.resolve(consumeAsync);
  }

  first<TDefault>(defaultValue: TDefault): Promise<T | TDefault>;

  first(): Promise<T | undefined>;

  first(...args: unknown[]) {
    // @ts-ignore
    return this.resolve(firstAsync, ...args);
  }

  last<TDefault>(defaultValue: TDefault): Promise<T | TDefault>;

  last(): Promise<T | undefined>;

  last(...args: unknown[]) {
    // @ts-ignore
    return this.resolve(lastAsync, ...args);
  }

  toLast(count: number): Promise<T[]> {
    count = toCount("toLast", count);
    return this.resolve(toLastAsync<T>, count);
  }
}
