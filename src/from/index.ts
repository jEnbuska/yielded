// How Yielded.from reads its source: which sources give an async pipeline, and
// each source as an iterable or an async iterable.
import {
  isAsyncIterable,
  isIterable,
  isIterator,
} from "../operators/utils/iteration.ts";
import { describe } from "../utils/describe.ts";

/** `Yielded.from`'s options, which give a pipeline its signal. */
export type IYieldedSignalOptions = {
  /**
   * Stops the whole pipeline when aborted: every step is closed, the source
   * included, and an async or parallel resolver rejects with the signal's
   * `reason`. In a pipeline that stays sync, the source reads nothing after
   * the abort, and the resolver throws the `reason` once it's done. It isn't
   * passed to the callbacks.
   * `undefined` gives no signal.
   */
  signal?: AbortSignal;
};

// A source with `[Symbol.iterator]` gives a sync pipeline even when it's
// async iterable too, as the first `from` overload types it (#163).
export function isAsyncSource(source: unknown): boolean {
  return (
    !isIterable(source) &&
    (isAsyncIterable(source) || source instanceof Promise)
  );
}

/**
 * A sync source as an iterable: an iterable as it is, and a plain iterator
 * wrapped by `Iterator.from`, which forwards `return()` to it. Anything else,
 * an object whose `next` isn't a function included, throws a `TypeError`.
 */
export function toIterable(source: unknown): Iterable<unknown> {
  if (isIterable(source)) return source;
  if (isIterator(source)) return Iterator.from(source);
  throw new TypeError(
    `Yielded.from(source): source must be an iterable, an async iterable, an iterator or a Promise of one, but got ${describe(source)}`,
  );
}

/**
 * An async source as an async iterable: an async iterable as it is, and a
 * `Promise` as one that awaits it, then reads what it resolved to as
 * `Yielded.from` would: a value that isn't a source rejects with a
 * `TypeError`.
 */
export function toAsyncIterable(
  source: AsyncIterable<unknown> | Promise<unknown>,
): AsyncIterable<unknown> {
  return isAsyncIterable(source) ? source : readResolved(source);
}

async function* readResolved(promise: Promise<unknown>) {
  const resolved = await promise;
  yield* isAsyncIterable(resolved) ? resolved : toIterable(resolved);
}
