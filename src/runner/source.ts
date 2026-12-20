// What Yielded takes as its source and as its `signal` option.
import { describe } from "../utils/describe.ts";
import { ignoreError } from "../utils/ignoreError.ts";
import { isPromiseLike } from "../utils/isPromiseLike.ts";
import type { IYieldedSource } from "../types.ts";
import type { IPipeline } from "./state.ts";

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

/** What can be opened: anything else throws a `TypeError`. */
export function assertIsSource(
  source: unknown,
): asserts source is Awaited<IYieldedSource> {
  if (isIterable(source) || isAsyncIterable(source) || isIterator(source)) {
    return;
  }
  throw new TypeError(
    `Yielded(source): source must be an iterable, an async iterable, an iterator or a Promise of one, but got ${describe(source)}`,
  );
}

/**
 * Opens a source: its sync iterator if it has one, else its async one, and an
 * iterator as it is. Anything else throws a `TypeError`.
 */
export function openSource(
  source: Awaited<IYieldedSource>,
): Iterator<unknown> | AsyncIterator<unknown> {
  // What a Promise resolved to is checked only here.
  assertIsSource(source);
  if (isIterable(source)) return source[Symbol.iterator]();
  if (isAsyncIterable(source)) return source[Symbol.asyncIterator]();
  return source;
}

/** `promise`, unless `signal` aborts first: then it rejects with its reason. */
export async function untilAborted<T>(
  promise: Promise<T> | T,
  signal: AbortSignal,
): Promise<T> {
  if (signal.aborted) {
    Promise.resolve(promise).catch(ignoreError);
    throw signal.reason;
  }
  // Only a Promise is waited for, so only it needs the listener.
  if (!(promise instanceof Promise)) return promise;

  const aborted = Promise.withResolvers<never>();
  const onAbort = () => aborted.reject(signal.reason);
  signal.addEventListener("abort", onAbort);
  return Promise.race([Promise.resolve(promise), aborted.promise]).finally(
    function () {
      signal.removeEventListener("abort", onAbort);
    },
  );
}

/**
 * Reads the next item of the pipeline's source. An item that is a `Promise`
 * is awaited, as one an operator gives is.
 */
export async function readSource(
  pipeline: IPipeline,
): Promise<IteratorResult<unknown, undefined>> {
  let item: IteratorResult<unknown, undefined>;
  try {
    pipeline.isSourceReading = true;
    item = await pipeline.source.next();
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
export function closeSource(pipeline: IPipeline): Promise<unknown> | undefined {
  if (!pipeline.isSourceOpen) return undefined;
  pipeline.isSourceOpen = false;
  const closing = new Promise((settle) => settle(pipeline.source.return?.()));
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
