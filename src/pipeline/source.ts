import { describe, ignoreError } from "../utils/error.ts";
import type { IYieldedSource } from "../types.ts";
import { isAsyncIterable, isIterable, isIterator } from "../utils/iterable.ts";

/**
 * What can be opened. Anything else throws a `TypeError`, a `Promise` of a
 * source too: the caller awaits it.
 */
export function assertIsSource(
  source: unknown,
): asserts source is IYieldedSource {
  if (isIterable(source) || isAsyncIterable(source) || isIterator(source)) {
    return;
  }
  throw new TypeError(
    `Yielded(source): source must be an iterable, an async iterable or an iterator, but got ${describe(source)}`,
  );
}

/** An iterator, sync or async: what an opened source is. */
export type AnyIterator<T = unknown> = Iterator<T> | AsyncIterator<T>;

/**
 * Opens a source: its sync iterator if it has one, else its async one, and an
 * iterator as it is.
 */
export function asOpenSource(source: IYieldedSource): AnyIterator<any> {
  if (isIterable(source)) return source[Symbol.iterator]();
  if (isAsyncIterable(source)) return source[Symbol.asyncIterator]();
  return source;
}
export function closeIterableSource(source: IYieldedSource) {
  // Nothing is opened yet, but a source that is an iterator was given open.
  if (isIterator(source)) {
    new Promise((settled) => settled(source.return?.())).catch(ignoreError);
  }
}
