// The resolvers that answer with one item or a yes or no. Those that can
// answer before the end return early, which closes the source.
import { assertIsCallback } from "../operators/utils.ts";

/** The first item, or `defaultValue` (`undefined` without one) if there is none. */
export async function first<T, TDefault = undefined>(
  pipeline: AsyncIterable<T>,
  defaultValue?: TDefault,
): Promise<T | TDefault> {
  for await (const next of pipeline) return next;
  return defaultValue as TDefault;
}

/** The last item, or `defaultValue` (`undefined` without one) if there is none. */
export async function last<T, TDefault = undefined>(
  pipeline: AsyncIterable<T>,
  defaultValue?: TDefault,
): Promise<T | TDefault> {
  let found: T | TDefault = defaultValue as TDefault;
  for await (const next of pipeline) found = next;
  return found;
}

export async function find<T>(
  pipeline: AsyncIterable<T>,
  predicate: (next: T, index: number) => unknown,
): Promise<T | undefined> {
  assertIsCallback("find", "predicate", predicate);
  let index = 0;
  for await (const next of pipeline) {
    if (predicate(next, index++)) return next;
  }
  return undefined;
}

export async function some<T>(
  pipeline: AsyncIterable<T>,
  predicate: (next: T, index: number) => unknown,
): Promise<boolean> {
  assertIsCallback("some", "predicate", predicate);
  let index = 0;
  for await (const next of pipeline) {
    if (predicate(next, index++)) return true;
  }
  return false;
}

export async function every<T>(
  pipeline: AsyncIterable<T>,
  predicate: (next: T, index: number) => unknown,
): Promise<boolean> {
  assertIsCallback("every", "predicate", predicate);
  let index = 0;
  for await (const next of pipeline) {
    if (!predicate(next, index++)) return false;
  }
  return true;
}
