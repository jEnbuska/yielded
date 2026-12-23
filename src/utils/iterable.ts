// What has an iterator, what is one, and what one answers.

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

export function isDoneResult(result: IteratorResult<unknown> | undefined) {
  return !!result?.done;
}

/** What an iterator answers once it is done. */
export function doneResult(): IteratorReturnResult<void> {
  return { done: true, value: undefined };
}

function isIteratorResult(result: unknown): result is IteratorResult<unknown> {
  return (
    (typeof result === "object" && result !== null) ||
    typeof result === "function"
  ); // any object, as the language asks: `{ done: true }` and `{}` have no `value`
}

export function assertIsIteratorResult(
  result: unknown,
): asserts result is IteratorResult<unknown> {
  if (isIteratorResult(result)) return;
  throw new TypeError(`Iterator result ${String(result)} is not an object`);
}
