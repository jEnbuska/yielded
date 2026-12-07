import type { IYieldedIterableSource } from "../../flows/types.ts";
import { doneResult } from "../../utils/doneResult.ts";

export function isAsyncIterableProvider<T>(
  value: unknown,
): value is IYieldedIterableSource<T, "async"> {
  return isIterableProvider(value) || isAsyncIterable(value);
}

// `value != null` rather than truthiness: an empty string is iterable too
// (#346).
export function isAsyncIterable<T>(value: unknown): value is AsyncIterable<T> {
  return (
    value != null &&
    typeof (value as AsyncIterable<any>)[Symbol.asyncIterator] === "function"
  );
}

export function isIterable<T>(value: unknown): value is Iterable<T> {
  return (
    value != null &&
    typeof (value as Iterable<any>)[Symbol.iterator] === "function"
  );
}

export function asyncIterableProviderToAsyncIterable<T>(
  value: IYieldedIterableSource<T, "async">,
): AsyncIterable<T> | Iterable<T> {
  if (isAsyncIterable<T>(value)) {
    return value;
  }
  if (isIterable<T>(value)) {
    return value;
  }
  const iterator = value as Iterator<T> | AsyncIterator<T>;
  return {
    [Symbol.asyncIterator](): AsyncIterator<T> {
      return {
        async next(): Promise<IteratorResult<T>> {
          return iterator.next();
        },
        // Closing early (break, take, an error) closes the iterator, as the
        // native Iterator.prototype.flatMap does.
        async return(): Promise<IteratorResult<T>> {
          await iterator.return?.();
          return doneResult();
        },
      };
    },
  };
}
/**
 * A plain iterator: any object, a function included, with a `next()` method,
 * as the native `Iterator.from` and `flatMap`'s GetIteratorFlattenable take.
 */
export function isIterator<T>(value: unknown): value is Iterator<T> {
  return isObject(value) && typeof (value as Iterator<T>).next === "function";
}

/** Any object, a function included, but not a string or another primitive. */
export function isObject(value: unknown): value is object {
  return (
    (typeof value === "object" && value !== null) || typeof value === "function"
  );
}

function isIterableProvider<T>(
  value: unknown,
): value is IYieldedIterableSource<T, "sync"> {
  return isIterator(value) || (isObject(value) && isIterable(value));
}
