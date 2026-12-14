// What Yielded takes as its source and as its `signal` option.
import { describe } from "../utils/describe.ts";

export type IAnyIterator = Iterator<unknown> | AsyncIterator<unknown>;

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

function isAsyncIterable(value: unknown): value is AsyncIterable<unknown> {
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
 * A source with `[Symbol.iterator]` gives a sync pipeline even when it's
 * async iterable too. An async iterable or a Promise gives an async one.
 */
export function isAsyncSource(source: unknown): boolean {
  return (
    !isIterable(source) &&
    (isAsyncIterable(source) || source instanceof Promise)
  );
}

/**
 * Opens a source: its sync iterator if it has one, else its async one, and an
 * iterator as it is. A Promise is awaited first, by the async loop.
 */
export function open(source: unknown): IAnyIterator {
  if (isIterable(source)) return source[Symbol.iterator]();
  if (isAsyncIterable(source)) return source[Symbol.asyncIterator]();
  if (isIterator(source)) return source;
  throw new TypeError(
    `Yielded(source): source must be an iterable, an async iterable, an iterator or a Promise of one, but got ${describe(source)}`,
  );
}

/** A Promise of a source, which is opened once it has resolved. */
export function isPromisedSource(source: unknown): source is Promise<unknown> {
  return !isIterable(source) && source instanceof Promise;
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
