import type { IYieldedSyncGenerator } from "../../generators/sync/types.ts";
import type { IDisposableParent } from "../../generators/types.ts";
import { consumeSync } from "../apply/consume.ts";
import { countSync } from "../apply/count.ts";
import { firstSync } from "../apply/first.ts";
import { groupBySync } from "../apply/groupBy.ts";
import { lastSync } from "../apply/last.ts";
import { maxBySync } from "../apply/maxBy.ts";
import { minBySync } from "../apply/minBy.ts";
import { sumBySync } from "../apply/sumBy.ts";
import { toReversedSync } from "../apply/toReversed.ts";
import { toSetSync } from "../apply/toSet.ts";
import { toSortedSync } from "../apply/toSorted.ts";
import { ResolversDisposableParent } from "../ResolversDisposableParent.ts";
import type { IYieldedResolver } from "./types.ts";

export class YieldedResolver<T>
  extends ResolversDisposableParent<IYieldedSyncGenerator<T>>
  implements IYieldedResolver<T>, Iterable<T>
{
  protected constructor(
    parent: IDisposableParent,
    generator: IYieldedSyncGenerator<T>,
    signal?: AbortSignal,
  ) {
    super(parent, generator, signal);
  }

  [Symbol.iterator]() {
    return this.iterateSync(this.generator);
  }

  [Symbol.dispose]() {
    this.return();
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
    this.resolveSync((generator) => generator.forEach(callback));
  }

  reduce<TOut>(
    reducer: (acc: TOut, next: T, index: number) => TOut,
    initialValue: TOut,
  ): TOut;

  // @ts-ignore
  reduce(reducer: (acc: T, next: T, index: number) => T): T;

  reduce(...args: [any, any?]) {
    return this.resolveSync((generator) => generator.reduce(...args));
  }

  toArray() {
    return this.resolveSync((generator) => generator.toArray());
  }

  toSet() {
    return this.resolveSync(toSetSync);
  }

  find<TOut extends T>(predicate: (next: T) => next is TOut): TOut | undefined;

  find(predicate: (next: T) => unknown): T | undefined;

  find(predicate: (next: T, index: number) => unknown): T | undefined {
    return this.resolveSync((generator) => generator.find(predicate));
  }

  some(predicate: (next: T, index: number) => unknown): boolean {
    return this.resolveSync((generator) => generator.some(predicate));
  }

  every(predicate: (next: T, index: number) => unknown): boolean {
    return this.resolveSync((generator) => generator.every(predicate));
  }

  toSorted(...args: Parameters<IYieldedResolver<T>["toSorted"]>) {
    return this.resolveSync(toSortedSync, ...args);
  }

  toReversed() {
    return this.resolveSync(toReversedSync);
  }

  minBy(selector: (next: T, index: number) => number): T;

  minBy<TDefault>(
    selector: (next: T, index: number) => number,
    defaultValue: TDefault,
  ): T | TDefault;

  minBy(...args: unknown[]) {
    // @ts-ignore
    return this.resolveSync(minBySync, ...args);
  }

  maxBy(selector: (next: T, index: number) => number): T;

  maxBy<TDefault>(
    selector: (next: T, index: number) => number,
    defaultValue: TDefault,
  ): T | TDefault;

  maxBy(...args: unknown[]) {
    // @ts-ignore
    return this.resolveSync(maxBySync, ...args);
  }

  sumBy(...args: Parameters<IYieldedResolver<T>["sumBy"]>) {
    return this.resolveSync(sumBySync, ...args);
  }

  count(...args: Parameters<IYieldedResolver<T>["count"]>) {
    return this.resolveSync(countSync, ...args);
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
    return this.resolveSync(groupBySync, ...args);
  }

  consume() {
    return this.resolveSync(consumeSync);
  }

  first<TDefault>(defaultValue: TDefault): T | TDefault;

  first(): T | undefined;

  first(...args: unknown[]) {
    // @ts-ignore
    return this.resolveSync(firstSync, ...args);
  }

  last<TDefault>(defaultValue: TDefault): T | TDefault;

  last(): T | undefined;

  last(...args: unknown[]) {
    // @ts-ignore
    return this.resolveSync(lastSync, ...args);
  }
}
