import { toCount } from "../../general/utils/count.ts";
import type { IYieldedSyncGenerator } from "../../generators/sync/types.ts";
import type { PipelineSignal } from "../../general/PipelineSignal.ts";
import { consumeSync } from "../apply/consume.ts";
import { countSync } from "../apply/count.ts";
import { firstSync } from "../apply/first.ts";
import { groupBySync } from "../apply/groupBy.ts";
import { lastSync } from "../apply/last.ts";
import { maxBySync } from "../apply/maxBy.ts";
import { minBySync } from "../apply/minBy.ts";
import { sumBySync } from "../apply/sumBy.ts";
import { toLastSync } from "../apply/toLast.ts";
import { toReversedSync } from "../apply/toReversed.ts";
import { toSetSync } from "../apply/toSet.ts";
import { toSortedSync } from "../apply/toSorted.ts";
import { SyncPipelineRunner } from "./SyncPipelineRunner.ts";
import type { IYieldedResolver } from "./types.ts";

export class YieldedResolver<T>
  extends SyncPipelineRunner<T>
  implements IYieldedResolver<T>, Iterable<T>
{
  protected constructor(
    generator: IYieldedSyncGenerator<T>,
    signal: PipelineSignal,
  ) {
    super(generator, signal);
  }

  [Symbol.iterator]() {
    return this.iterate();
  }

  next(): IteratorResult<T, void | undefined> {
    return this.generator.next();
  }

  return(): IteratorResult<T, void | undefined> {
    return this.generator.return?.() ?? { done: true, value: undefined };
  }

  throw(e: any): IteratorResult<T, void | undefined> {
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
