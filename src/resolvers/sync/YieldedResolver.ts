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

/** Stops before pulling the next item once the signal is aborted. */
function* abortable<T>(
  generator: IYieldedSyncGenerator<T>,
  signal: AbortSignal,
): IYieldedSyncGenerator<T> {
  if (signal.aborted) {
    generator.return?.();
    return;
  }
  for (const next of generator) {
    yield next;
    if (signal.aborted) return;
  }
}

export class YieldedResolver<T>
  extends ResolversDisposableParent<IYieldedSyncGenerator<T>>
  implements IYieldedResolver<T>, Iterable<T>
{
  protected constructor(
    parent: IDisposableParent,
    generator: IYieldedSyncGenerator<T>,
    signal?: AbortSignal,
  ) {
    // A sync pipeline can't be stopped from an abort listener: the abort can
    // come from a callback while the generators are running, and return()
    // would throw. The signal is checked between items instead.
    super(parent, signal ? abortable(generator, signal) : generator);
  }

  *[Symbol.iterator]() {
    try {
      for (const next of this.generator) {
        yield next;
      }
    } finally {
      this.generator[Symbol.dispose]();
    }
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

  #apply<TArgs extends any[], TReturn>(
    cb: (...args: [IYieldedSyncGenerator<T>, ...TArgs]) => TReturn,
    ...args: TArgs
  ): TReturn {
    try {
      return cb(this.generator, ...args);
    } finally {
      this.generator[Symbol.dispose]();
    }
  }

  forEach(callback: (next: T, index: number) => unknown): void {
    this.#apply((generator) => generator.forEach(callback));
  }

  reduce<TOut>(
    reducer: (acc: TOut, next: T, index: number) => TOut,
    initialValue: TOut,
  ): TOut;

  // @ts-ignore
  reduce(reducer: (acc: T, next: T, index: number) => T): T;

  reduce(...args: [any, any?]) {
    return this.#apply((generator) => generator.reduce(...args));
  }

  toArray() {
    return this.#apply((generator) => generator.toArray());
  }

  toSet() {
    return this.#apply(toSetSync);
  }

  find<TOut extends T>(predicate: (next: T) => next is TOut): TOut | undefined;

  find(predicate: (next: T) => unknown): T | undefined;

  find(predicate: (next: T, index: number) => unknown): T | undefined {
    return this.#apply((generator) => generator.find(predicate));
  }

  some(predicate: (next: T, index: number) => unknown): boolean {
    return this.#apply((generator) => generator.some(predicate));
  }

  every(predicate: (next: T, index: number) => unknown): boolean {
    return this.#apply((generator) => generator.every(predicate));
  }

  toSorted(...args: Parameters<IYieldedResolver<T>["toSorted"]>) {
    return this.#apply(toSortedSync, ...args);
  }

  toReversed() {
    return this.#apply(toReversedSync);
  }

  minBy(selector: (next: T, index: number) => number): T;

  minBy<TDefault>(
    selector: (next: T, index: number) => number,
    defaultValue: TDefault,
  ): T | TDefault;

  minBy(...args: unknown[]) {
    // @ts-ignore
    return this.#apply(minBySync, ...args);
  }

  maxBy(selector: (next: T, index: number) => number): T;

  maxBy<TDefault>(
    selector: (next: T, index: number) => number,
    defaultValue: TDefault,
  ): T | TDefault;

  maxBy(...args: unknown[]) {
    // @ts-ignore
    return this.#apply(maxBySync, ...args);
  }

  sumBy(...args: Parameters<IYieldedResolver<T>["sumBy"]>) {
    return this.#apply(sumBySync, ...args);
  }

  count(...args: Parameters<IYieldedResolver<T>["count"]>) {
    return this.#apply(countSync, ...args);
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
    return this.#apply(groupBySync, ...args);
  }

  consume() {
    return this.#apply(consumeSync);
  }

  first<TDefault>(defaultValue: TDefault): T | TDefault;

  first(): T | undefined;

  first(...args: unknown[]) {
    // @ts-ignore
    return this.#apply(firstSync, ...args);
  }

  last<TDefault>(defaultValue: TDefault): T | TDefault;

  last(): T | undefined;

  last(...args: unknown[]) {
    // @ts-ignore
    return this.#apply(lastSync, ...args);
  }
}
