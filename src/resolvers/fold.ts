// The resolvers that fold every item into one value.
import { assertIsCallback } from "../utils/callback.ts";
import { END, type IYieldedResolver } from "../runner/protocol.ts";

export function* count<T>(): IYieldedResolver<T, number> {
  let total = 0;
  for (let next = yield; next !== END; next = yield) total++;
  return total;
}

export function* sumBy<T>(
  selector: (next: T, index: number) => number,
): IYieldedResolver<T, number> {
  assertIsCallback("sumBy", "selector", selector);
  let index = 0;
  let total = 0;
  for (let next = yield; next !== END; next = yield) {
    total += selector(next, index++);
  }
  return total;
}

function emptyError(method: string): TypeError {
  return new TypeError(
    `${method}: the pipeline gave no items, and no default value was given`,
  );
}

/** The item `selector` scores best by `isBetter`; the first of equal ones. */
function* bestBy<T, TDefault>(
  method: string,
  isBetter: (score: number, best: number) => boolean,
  selector: (next: T, index: number) => number,
  rest: [] | [TDefault],
): IYieldedResolver<T, T | TDefault> {
  assertIsCallback(method, "selector", selector);
  let index = 0;
  let found: { item: T; score: number } | undefined;
  for (let next = yield; next !== END; next = yield) {
    const score = selector(next, index++);
    if (!found || isBetter(score, found.score)) found = { item: next, score };
  }
  if (found) return found.item;
  if (rest.length > 0) return rest[0] as TDefault;
  throw emptyError(method);
}

/** Throws a `TypeError` on an empty pipeline unless a default value is given. */
export function minBy<T, TDefault = never>(
  selector: (next: T, index: number) => number,
  ...rest: [] | [TDefault]
): IYieldedResolver<T, T | TDefault> {
  return bestBy("minBy", (score, best) => score < best, selector, rest);
}

/** Throws a `TypeError` on an empty pipeline unless a default value is given. */
export function maxBy<T, TDefault = never>(
  selector: (next: T, index: number) => number,
  ...rest: [] | [TDefault]
): IYieldedResolver<T, T | TDefault> {
  return bestBy("maxBy", (score, best) => score > best, selector, rest);
}

/**
 * The items by the key `keySelector` gives each, in an object without a
 * prototype, as `Object.groupBy` returns. Every key in `groups` is there,
 * with an empty array if no item had it.
 */
export function* groupBy<T, TKey extends PropertyKey>(
  keySelector: (next: T, index: number) => TKey,
  groups: readonly PropertyKey[] = [],
): IYieldedResolver<T, Record<PropertyKey, T[]>> {
  assertIsCallback("groupBy", "keySelector", keySelector);
  const result: Record<PropertyKey, T[]> = Object.create(null);
  for (const group of groups) result[group] = [];
  let index = 0;
  for (let next = yield; next !== END; next = yield) {
    const key: PropertyKey = keySelector(next, index++);
    (result[key] ??= []).push(next);
  }
  return result;
}

/**
 * Without an initial value the first item is the first `acc`, and an empty
 * pipeline throws a `TypeError`, as `Iterator.prototype.reduce` does.
 */
export function* reduce<T, TOut>(
  reducer: (acc: TOut, next: T, index: number) => TOut,
  ...rest: [] | [TOut]
): IYieldedResolver<T, TOut> {
  assertIsCallback("reduce", "reducer", reducer);
  let index = 0;
  let acc: TOut;
  if (rest.length > 0) acc = rest[0] as TOut;
  else {
    const next = yield;
    if (next === END) throw emptyError("reduce");
    // With no initial value, `TOut` is `T`.
    acc = next as unknown as TOut;
    index = 1;
  }
  for (let next = yield; next !== END; next = yield) {
    acc = reducer(acc, next, index++);
  }
  return acc;
}
