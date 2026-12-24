// The resolvers that fold every item into one value.
import { assertIsCallback } from "../operators/utils.ts";

export async function count<T>(pipeline: AsyncIterable<T>): Promise<number> {
  let total = 0;
  for await (const _next of pipeline) total++;
  return total;
}

export async function sumBy<T>(
  pipeline: AsyncIterable<T>,
  selector: (next: T, index: number) => number,
): Promise<number> {
  assertIsCallback("sumBy", "selector", selector);
  let index = 0;
  let total = 0;
  for await (const next of pipeline) {
    total += selector(next, index++);
  }
  return total;
}

function emptyError(method: string): TypeError {
  return new TypeError(
    `${method}: the pipeline gave no items, and no default value was given`,
  );
}

function nanError(method: string, index: number): TypeError {
  return new TypeError(
    `${method}(selector): selector gave NaN for the item at index ${index}`,
  );
}

/** The item `selector` scores best by `isBetter`; the first of equal ones. */
async function bestBy<T, TDefault>(
  pipeline: AsyncIterable<T>,
  method: string,
  isBetter: (score: number, best: number) => boolean,
  selector: (next: T, index: number) => number,
  rest: [] | [TDefault],
): Promise<T | TDefault> {
  assertIsCallback(method, "selector", selector);
  let index = 0;
  let found: { item: T; score: number } | undefined;
  for await (const next of pipeline) {
    const score = selector(next, index);
    if (Number.isNaN(score)) throw nanError(method, index); // nothing is smaller or larger than NaN, so the result would depend on where it is
    if (!found || isBetter(score, found.score)) found = { item: next, score };
    index++;
  }
  if (found) return found.item;
  if (rest.length > 0) return rest[0] as TDefault;
  throw emptyError(method);
}

/** Rejects with a `TypeError` on an empty pipeline unless a default value is given, and on a score that is `NaN`. */
export function minBy<T, TDefault = never>(
  pipeline: AsyncIterable<T>,
  selector: (next: T, index: number) => number,
  ...rest: [] | [TDefault]
): Promise<T | TDefault> {
  return bestBy(
    pipeline,
    "minBy",
    (score, best) => score < best,
    selector,
    rest,
  );
}

/** Rejects with a `TypeError` on an empty pipeline unless a default value is given, and on a score that is `NaN`. */
export function maxBy<T, TDefault = never>(
  pipeline: AsyncIterable<T>,
  selector: (next: T, index: number) => number,
  ...rest: [] | [TDefault]
): Promise<T | TDefault> {
  return bestBy(
    pipeline,
    "maxBy",
    (score, best) => score > best,
    selector,
    rest,
  );
}

/**
 * The items by the key `keySelector` gives each, in an object without a
 * prototype, as `Object.groupBy` returns. Every key in `groups` is there,
 * with an empty array if no item had it.
 */
export async function groupBy<T, TKey extends PropertyKey>(
  pipeline: AsyncIterable<T>,
  keySelector: (next: T, index: number) => TKey,
  groups: readonly PropertyKey[] = [],
): Promise<Record<PropertyKey, T[]>> {
  assertIsCallback("groupBy", "keySelector", keySelector);
  const result: Record<PropertyKey, T[]> = Object.create(null);
  for (const group of groups) result[group] = [];
  let index = 0;
  for await (const next of pipeline) {
    const key: PropertyKey = keySelector(next, index++);
    (result[key] ??= []).push(next);
  }
  return result;
}

/**
 * Without an initial value the first item is the first `acc`, and an empty
 * pipeline rejects with a `TypeError`, as `Iterator.prototype.reduce` does.
 */
export async function reduce<T, TOut>(
  pipeline: AsyncIterable<T>,
  reducer: (acc: TOut, next: T, index: number) => TOut,
  ...rest: [] | [TOut]
): Promise<TOut> {
  assertIsCallback("reduce", "reducer", reducer);
  let index = 0;
  let isStarted = rest.length > 0;
  let acc = rest[0] as TOut;
  for await (const next of pipeline) {
    // With no initial value, `TOut` is `T`.
    acc = isStarted ? reducer(acc, next, index) : (next as unknown as TOut);
    isStarted = true;
    index++;
  }
  if (!isStarted) throw emptyError("reduce");
  return acc;
}
