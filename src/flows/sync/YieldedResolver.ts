import { toCount } from "../../utils/count.ts";
import type { IYieldedSyncGenerator, IYieldedResolver } from "./types.ts";
import type { IPipelineSignal } from "../../pipeline/PipelineSignal.ts";
import { consumeSync } from "../../resolvers/consume/index.ts";
import { countSync } from "../../resolvers/count/index.ts";
import { firstSync } from "../../resolvers/first/index.ts";
import { groupBySync } from "../../resolvers/groupBy/index.ts";
import { lastSync } from "../../resolvers/last/index.ts";
import { maxBySync } from "../../resolvers/maxBy/index.ts";
import { minBySync } from "../../resolvers/minBy/index.ts";
import { sumBySync } from "../../resolvers/sumBy/index.ts";
import { toLastSync } from "../../resolvers/toLast/index.ts";
import { toReversedSync } from "../../resolvers/toReversed/index.ts";
import { toSetSync } from "../../resolvers/toSet/index.ts";
import { toSortedSync } from "../../resolvers/toSorted/index.ts";
import { SyncPipelineRunner } from "./SyncPipelineRunner.ts";
import type { INoValue } from "../types.ts";
import { doneResult } from "../../utils/doneResult.ts";

export class YieldedResolver<T>
  extends SyncPipelineRunner<T>
  implements IYieldedResolver<T>, Iterable<T>
{
  protected constructor(
    generator: IYieldedSyncGenerator<T>,
    signal: IPipelineSignal,
  ) {
    super(generator, signal);
  }

  [Symbol.iterator]() {
    return this.iterate();
  }

  next(): IteratorResult<T, INoValue> {
    return this.generator.next();
  }

  return(): IteratorResult<T, INoValue> {
    return this.generator.return?.() ?? doneResult();
  }

  throw(e: any): IteratorResult<T, INoValue> {
    if (!this.generator.throw) throw e;
    return this.generator.throw(e);
  }

  forEach(callback: (next: T, index: number) => unknown): void {
    this.resolve((generator) => generator.forEach(callback));
  }

  reduce<TOut>(
    reducer: (acc: TOut, next: T, index: number) => TOut,
    initialValue: TOut,
  ): TOut;

  // @ts-ignore
  reduce(reducer: (acc: T, next: T, index: number) => T): T;

  reduce(...args: [any, any?]) {
    return this.resolve((generator) => generator.reduce(...args));
  }

  toArray() {
    return this.resolve((generator) => generator.toArray());
  }

  toSet() {
    return this.resolve(toSetSync);
  }

  find<TOut extends T>(
    predicate: (next: T, index: number) => next is TOut,
  ): TOut | undefined;

  find(predicate: (next: T, index: number) => unknown): T | undefined;

  find(predicate: (next: T, index: number) => unknown): T | undefined {
    return this.resolve((generator) => generator.find(predicate));
  }

  some(predicate: (next: T, index: number) => unknown): boolean {
    return this.resolve((generator) => generator.some(predicate));
  }

  every(predicate: (next: T, index: number) => unknown): boolean {
    return this.resolve((generator) => generator.every(predicate));
  }

  toSorted(...args: Parameters<IYieldedResolver<T>["toSorted"]>) {
    return this.resolve(toSortedSync, ...args);
  }

  toReversed() {
    return this.resolve(toReversedSync);
  }

  minBy(selector: (next: T, index: number) => number): T;

  minBy<TDefault>(
    selector: (next: T, index: number) => number,
    defaultValue: TDefault,
  ): T | TDefault;

  minBy(...args: unknown[]) {
    // @ts-ignore
    return this.resolve(minBySync, ...args);
  }

  maxBy(selector: (next: T, index: number) => number): T;

  maxBy<TDefault>(
    selector: (next: T, index: number) => number,
    defaultValue: TDefault,
  ): T | TDefault;

  maxBy(...args: unknown[]) {
    // @ts-ignore
    return this.resolve(maxBySync, ...args);
  }

  sumBy(...args: Parameters<IYieldedResolver<T>["sumBy"]>) {
    return this.resolve(sumBySync, ...args);
  }

  count(...args: Parameters<IYieldedResolver<T>["count"]>) {
    return this.resolve(countSync, ...args);
  }

  groupBy<TKey extends PropertyKey, const TGroups extends PropertyKey>(
    keySelector: (next: T, index: number) => TKey,
    groups: TGroups[],
  ): Record<TGroups, T[]> & Partial<Record<Exclude<TKey, TGroups>, T[]>>;

  groupBy<TKey extends PropertyKey>(
    keySelector: (next: T, index: number) => TKey,
    groups?: undefined,
  ): Partial<Record<TKey, T[]>>;

  groupBy(...args: unknown[]): any {
    // @ts-expect-error
    return this.resolve(groupBySync, ...args);
  }

  consume() {
    return this.resolve(consumeSync);
  }

  first<TDefault>(defaultValue: TDefault): T | TDefault;

  first(): T | undefined;

  first(...args: unknown[]) {
    // @ts-ignore
    return this.resolve(firstSync, ...args);
  }

  last<TDefault>(defaultValue: TDefault): T | TDefault;

  last(): T | undefined;

  last(...args: unknown[]) {
    // @ts-ignore
    return this.resolve(lastSync, ...args);
  }

  toLast(count: number): T[] {
    count = toCount("toLast", count);
    return this.resolve(toLastSync<T>, count);
  }
}
