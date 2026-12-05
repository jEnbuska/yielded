import type { IYieldedIterableSource } from "../../../general/types.ts";

export function isAsyncIterableProvider<T>(
  value: unknown,
): value is IYieldedIterableSource<T, "async"> {
  return isIterableProvider(value) || isAsyncIterable(value);
}

export function isAsyncIterable<T>(value: unknown): value is AsyncIterable<T> {
  return (
    Boolean(value) &&
    typeof (value as AsyncIterable<any>)[Symbol.asyncIterator] === "function"
  );
}

export function isIterable<T>(value: unknown): value is Iterable<T> {
  return (
    Boolean(value) &&
    typeof (value as Iterable<any>)[Symbol.iterator] === "function"
  );
}

/**
 * What `flatMap`'s mapper returned, as an iterator for `asyncStep`: an async
 * iterable's or a sync iterable's own, or the iterator itself. A sync one's
 * items are awaited where `flatMap` yields them.
 */
export function toIterator<T>(
  value: IYieldedIterableSource<T, "async">,
): AsyncIterator<T, unknown, undefined> | Iterator<T, unknown, undefined> {
  if (isAsyncIterable<T>(value)) return value[Symbol.asyncIterator]();
  if (isIterable<T>(value)) return value[Symbol.iterator]();
  return value as Iterator<T> | AsyncIterator<T>;
}

function isIterableProvider<T>(
  value: unknown,
): value is IYieldedIterableSource<T, "sync"> {
  // Any object, a function included, as the native flatMap's
  // GetIteratorFlattenable accepts.
  if (!value || (typeof value !== "object" && typeof value !== "function")) {
    return false;
  }
  if ("next" in value && typeof (value as any).next === "function") return true;
  return typeof (value as Iterable<any>)[Symbol.iterator] === "function";
}
