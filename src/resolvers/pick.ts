// The resolvers that answer with one item or a yes or no. Those that can
// answer before the end return early, which closes the source.
import { assertIsCallback } from "../utils/callback.ts";
import { END, type IYieldedResolver } from "../runner/protocol.ts";

/** The first item, or `defaultValue` (`undefined` without one) if there is none. */
export function* first<T, TDefault = undefined>(
  defaultValue?: TDefault,
): IYieldedResolver<T, T | TDefault> {
  const next = yield;
  return next === END ? (defaultValue as TDefault) : next;
}

/** The last item, or `defaultValue` (`undefined` without one) if there is none. */
export function* last<T, TDefault = undefined>(
  defaultValue?: TDefault,
): IYieldedResolver<T, T | TDefault> {
  let found: T | TDefault = defaultValue as TDefault;
  for (let next = yield; next !== END; next = yield) found = next;
  return found;
}

export function* find<T>(
  predicate: (next: T, index: number) => unknown,
): IYieldedResolver<T, T | undefined> {
  assertIsCallback("find", "predicate", predicate);
  let index = 0;
  for (let next = yield; next !== END; next = yield) {
    if (predicate(next, index++)) return next;
  }
  return undefined;
}

export function* some<T>(
  predicate: (next: T, index: number) => unknown,
): IYieldedResolver<T, boolean> {
  assertIsCallback("some", "predicate", predicate);
  let index = 0;
  for (let next = yield; next !== END; next = yield) {
    if (predicate(next, index++)) return true;
  }
  return false;
}

export function* every<T>(
  predicate: (next: T, index: number) => unknown,
): IYieldedResolver<T, boolean> {
  assertIsCallback("every", "predicate", predicate);
  let index = 0;
  for (let next = yield; next !== END; next = yield) {
    if (!predicate(next, index++)) return false;
  }
  return true;
}
