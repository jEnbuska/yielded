// What Yielded takes as its source and as its `signal` option.
import { describe } from "../utils/describe.ts";
import { ignoreError } from "../utils/ignoreError.ts";
import { isPromiseLike } from "../utils/isPromiseLike.ts";
import type { IOperatorInput } from "./protocol.ts";

type IAnyIterator = Iterator<unknown> | AsyncIterator<unknown>;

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
 * Opens a source: its sync iterator if it has one, else its async one, and an
 * iterator as it is. A Promise is awaited first, by the loop.
 */
function open(source: unknown): IAnyIterator {
  if (isIterable(source)) return source[Symbol.iterator]();
  if (isAsyncIterable(source)) return source[Symbol.asyncIterator]();
  if (isIterator(source)) return source;
  throw new TypeError(
    `Yielded(source): source must be an iterable, an async iterable, an iterator or a Promise of one, but got ${describe(source)}`,
  );
}

/** A Promise of a source, which is opened once it has resolved. */
function isPromisedSource(source: unknown): source is Promise<unknown> {
  return !isIterable(source) && source instanceof Promise;
}

/** Opens the source of a pipeline, which reads it and closes it. */
export function openSource(source: unknown) {
  // A Promise's source is opened at the first read, once it has resolved.
  let iterator = isPromisedSource(source) ? undefined : open(source);
  let isOpen = true;
  let isReading = false;
  const readItem = async (): Promise<IOperatorInput> => {
    try {
      if (!iterator) {
        const resolved = await source;
        // An abort may have closed the pipeline while this waited.
        if (!isOpen) return { done: true, value: undefined };
        iterator = open(resolved);
      }
      isReading = true;
      const item = await iterator.next();
      isReading = false;
      if (item.done) isOpen = false;
      return item;
    } catch (error) {
      // Closed in the meantime, so nobody waits for this read any more.
      if (!isOpen) return { done: true, value: undefined };
      // A source that failed isn't closed, just as `for…of` doesn't close it.
      isReading = false;
      isOpen = false;
      throw error;
    }
  };
  return {
    /** An item that is a `Promise` is awaited, as one an operator gives is. */
    async readSource(): Promise<IOperatorInput> {
      const item = await readItem();
      if (item.done || !isPromiseLike(item.value)) return item;
      try {
        return { done: false, value: await item.value };
      } catch (error) {
        // Closed in the meantime, so nobody waits for this item any more.
        if (!isOpen) return { done: true, value: undefined };
        // The source itself didn't fail, so the pipeline closes it.
        throw error;
      }
    },
    /** Gives a `Promise` if closing it is something to wait for. */
    closeSource(): Promise<unknown> | undefined {
      if (!isOpen) return undefined;
      isOpen = false;
      const closing = new Promise((settle) => settle(iterator?.return?.()));
      if (!isReading) return closing;
      // One in the middle of a read closes after that, if ever.
      closing.catch(ignoreError);
      return undefined;
    },
  };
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
