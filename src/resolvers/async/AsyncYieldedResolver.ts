import type { IMaybeAsync } from "../../general/types.ts";
import { toCount } from "../../general/utils/count.ts";
import type { IYieldedAsyncGenerator } from "../../generators/async/types.ts";
import type { PipelineSignal } from "../../general/PipelineSignal.ts";
import { consumeAsync } from "../apply/consume.ts";
import { countAsync } from "../apply/count.ts";
import { everyAsync } from "../apply/every.ts";
import { findAsync } from "../apply/find.ts";
import { firstAsync } from "../apply/first.ts";
import { forEachAsync } from "../apply/forEach.ts";
import { groupByAsync } from "../apply/groupBy.ts";
import { lastAsync } from "../apply/last.ts";
import { maxByAsync } from "../apply/maxBy.ts";
import { minByAsync } from "../apply/minBy.ts";
import { reduceAsync } from "../apply/reduce.ts";
import { someAsync } from "../apply/some.ts";
import { sumByAsync } from "../apply/sumBy.ts";
import { toArrayAsync } from "../apply/toArray.ts";
import { toLastAsync } from "../apply/toLast.ts";
import { toReversedAsync } from "../apply/toReversed.ts";
import { toSetAsync } from "../apply/toSet.ts";
import { toSortedAsync } from "../apply/toSorted.ts";
import { toSortedIncrementallyAsync } from "../apply/toSortedIncrementally.ts";
import type { IYieldedResolver } from "../sync/types.ts";
import { AsyncResolversDisposableParent } from "./AsyncResolversDisposableParent.ts";
import type { IAsyncYieldedResolver } from "./types.ts";

export class AsyncYieldedResolver<T>
  extends AsyncResolversDisposableParent<T>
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
    predicate: (next: T) => next is TOut,
  ): Promise<TOut | undefined>;

  find(predicate: (next: T) => unknown): Promise<T | undefined>;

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
