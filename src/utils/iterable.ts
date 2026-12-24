// What has an iterator, what is one, and what one answers.

function isObject(value: unknown): value is object {
  return (
    (typeof value === "object" && value !== null) || typeof value === "function"
  );
}

function isIterable(value: unknown): value is Iterable<unknown> {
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

/** What `Yielded(…)` reads, and what `flatMap`'s mapper returns: it has an iterator, or is one. */
export function isIterableOrIterator(
  value: unknown,
): value is Iterable<unknown> | AsyncIterable<unknown> | AnyIterator {
  return isIterable(value) || isAsyncIterable(value) || isIterator(value);
}

/** An iterator, sync or async. */
export type AnyIterator<T = unknown> = Iterator<T> | AsyncIterator<T>;

/**
 * Opens what can be read: its sync iterator if it has one, else its async
 * one, and an iterator as it is.
 */
export function openIterator<T>(
  readable: Iterable<T> | AsyncIterable<T> | AnyIterator<T>,
): AnyIterator<T> {
  if (isIterable(readable)) return readable[Symbol.iterator]();
  if (isAsyncIterable(readable)) return readable[Symbol.asyncIterator]();
  return readable;
}

/**
 * Closes an iterator, as the language does: one with no `return()` is left
 * as it is, and what `return()` answers must be an object.
 */
export async function closeIterator(iterator: AnyIterator): Promise<void> {
  if (iterator.return) assertIsIteratorResult(await iterator.return());
}

export function isDoneResult(result: IteratorResult<unknown> | undefined) {
  return !!result?.done;
}

function isIteratorResult(result: unknown): result is IteratorResult<unknown> {
  return isObject(result); // any object, as the language asks: `{ done: true }` and `{}` have no `value`
}

export function assertIsIteratorResult(
  result: unknown,
): asserts result is IteratorResult<unknown> {
  if (isIteratorResult(result)) return;
  throw new TypeError(`Iterator result ${String(result)} is not an object`);
}
