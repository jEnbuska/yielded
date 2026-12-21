// What Yielded takes as its source and as its `signal` option.
import { describe, ignoreError } from "../utils/error.ts";
import { isPromiseLike } from "../utils/isPromiseLike.ts";
import type { IYieldedSource } from "../types.ts";

function isObject(value: unknown): value is object {
  return (
    (typeof value === "object" && value !== null) || typeof value === "function"
  );
}

export function isIterable(value: unknown): value is Iterable<unknown> {
  return (
    value != null &&
    typeof (value as Iterable<unknown>)[Symbol.iterator] === "function"
  );
}

export function isAsyncIterable(
  value: unknown,
): value is AsyncIterable<unknown> {
  return (
    value != null &&
    typeof (value as AsyncIterable<unknown>)[Symbol.asyncIterator] ===
      "function"
  );
}

export function isIterator(value: unknown): value is Iterator<unknown> {
  return (
    isObject(value) && typeof (value as Iterator<unknown>).next === "function"
  );
}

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

/**
 * Opens a source: its sync iterator if it has one, else its async one, and an
 * iterator as it is.
 */
export function asOpenSource(
  source: IYieldedSource,
): Iterator<unknown> | AsyncIterator<unknown> {
  if (isIterable(source)) return source[Symbol.iterator]();
  if (isAsyncIterable(source)) return source[Symbol.asyncIterator]();
  return source;
}

/** A source that was opened, with where it is (`sourceToOperator`). */
type IOpenSource = {
  openSource: Iterator<unknown> | AsyncIterator<unknown>;
  /** It hasn't ended, failed or been closed. */
  isSourceOpen: boolean;
  /** Its `next()` hasn't answered. */
  isSourceReading: boolean;
};

/**
 * Reads the next item of the pipeline's source. An item that is a `Promise`
 * is awaited, as one an operator gives is.
 */
export async function readSource(
  pipeline: IOpenSource,
): Promise<IteratorResult<unknown, undefined>> {
  let item: IteratorResult<unknown, undefined>;
  try {
    pipeline.isSourceReading = true;
    item = await pipeline.openSource.next();
    pipeline.isSourceReading = false;
  } catch (error) {
    // Closed in the meantime, so nobody waits for this read any more.
    if (!pipeline.isSourceOpen) return { done: true, value: undefined };
    // A source that failed isn't closed, just as `for…of` doesn't close it.
    pipeline.isSourceReading = false;
    pipeline.isSourceOpen = false;
    throw error;
  }
  if (item.done) pipeline.isSourceOpen = false;
  if (item.done || !isPromiseLike(item.value)) return item;
  try {
    return { done: false, value: await item.value };
  } catch (error) {
    // Closed in the meantime, so nobody waits for this item any more.
    if (!pipeline.isSourceOpen) return { done: true, value: undefined };
    // The source itself didn't fail, so the pipeline closes it.
    throw error;
  }
}

/**
 * Closes the pipeline's source, once. Gives a `Promise` if closing it is
 * something to wait for.
 */
export function closeSource(
  pipeline: IOpenSource,
): Promise<unknown> | undefined {
  if (!pipeline.isSourceOpen) return undefined;
  pipeline.isSourceOpen = false;
  const closing = new Promise((settle) =>
    settle(pipeline.openSource.return?.()),
  );
  if (!pipeline.isSourceReading) return closing;
  // One in the middle of a read closes after that, if ever.
  closing.catch(ignoreError);
  return undefined;
}

/**
 * The `signal` option is an `AbortSignal`. Anything else but `undefined`
 * throws a `TypeError` when `Yielded` is called.
 */
export function assertIsAbortSignal(
  signal: unknown,
): asserts signal is AbortSignal {
  if (signal instanceof AbortSignal) return;
  throw new TypeError(
    `Yielded(source, { signal }): signal must be an AbortSignal or undefined, but got ${describe(signal)}`,
  );
}

export function closeIterableSource(source: IYieldedSource) {
  // Nothing is opened yet, but a source that is an iterator was given open.
  if (isIterator(source)) {
    new Promise((settled) => settled(source.return?.())).catch(ignoreError);
  }
}
