import { describe } from "../utils/error.ts";
import type { IYieldedSource } from "../types.ts";
import {
  assertIsIteratorResult,
  isAsyncIterable,
  isIterable,
  isIterator,
} from "../utils/iterable.ts";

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

/**
 * Closes an opened source, as the language does: one with no `return()` is
 * left as it is, and what `return()` answers must be an object.
 */
export async function closeSource(iterator: AnyIterator): Promise<void> {
  if (iterator.return) assertIsIteratorResult(await iterator.return());
}
