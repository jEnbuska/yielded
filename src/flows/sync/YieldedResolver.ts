import { toCount } from "../../utils/count.ts";
import type { IYieldedSyncGenerator, IYieldedResolver } from "./types.ts";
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
import type { INoValue } from "../types.ts";
import { withMethodsOf } from "./withMethodsOf.ts";

/**
 * A sync pipeline's resolvers, and its iterator protocol, which is its last
 * step's (#411): with no steps, that's `Iterator.from(source)`. A resolver
 * runs on the last step, which closes what it stops early as the native
 * helpers do, and throws the user's signal's reason if it has aborted by the
 * time it's done. A read after the abort throws it from the source.
 */
export class YieldedResolver<T> implements IYieldedResolver<T> {
  protected readonly generator: IYieldedSyncGenerator<T>;

  protected readonly abortSignal: AbortSignal | undefined;

  /**
   * The last step's `return()`, where it has one. With no steps over an
   * array, a Set, a Map or a string, it has none, as `Iterator.from` gives
   * none (#411). The public types say where it may be missing.
   */
  declare readonly return: (value?: undefined) => IteratorResult<T, INoValue>;

  /**
   * The last step's `throw()`, where it has one: with no steps over a
   * generator, the generator's own (#404). After a step there's none, as a
   * helper has none.
   */
  declare readonly throw?: (error?: unknown) => IteratorResult<T, INoValue>;

  protected constructor(
    generator: IYieldedSyncGenerator<T>,
    abortSignal: AbortSignal | undefined,
  ) {
    this.generator = generator;
    this.abortSignal = abortSignal;
    withMethodsOf(this, generator);
  }

  /**
   * The pipeline itself, as a native Iterator helper is its own iterator
   * (#406). It keeps a native helper's type (#386): the pipeline has every
   * member of one but `[Symbol.toStringTag]`, hence the cast.
   */
  [Symbol.iterator](): IteratorObject<T, INoValue, INoValue> {
    return this as unknown as IteratorObject<T, INoValue, INoValue>;
  }

  /** Calls `return()` if there is one, as `Iterator.prototype[Symbol.dispose]` does. */
  [Symbol.dispose](): void {
    this.return?.();
  }

  /**
   * The last step's `next()`, read when it's asked for, as a consumer reads
   * an iterator's: a `for...of` reads it once, `next()` by hand on each call.
   */
  get next(): (value?: undefined) => IteratorResult<T, INoValue> {
    const { generator } = this;
    return generator.next.bind(generator) as (
      value?: undefined,
    ) => IteratorResult<T, INoValue>;
  }

  /**
   * Runs `resolver` on the last step, and throws the user's signal's reason
   * if it has aborted by the time `resolver` is done.
   */
  protected resolve<TArgs extends any[], TReturn>(
    resolver: (generator: IYieldedSyncGenerator<T>, ...args: TArgs) => TReturn,
    ...args: TArgs
  ): TReturn {
    const result = resolver(this.generator, ...args);
    this.abortSignal?.throwIfAborted();
    return result;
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
