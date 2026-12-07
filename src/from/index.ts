// How Yielded.from reads its source: which sources give an async pipeline, and
// each source as an iterable or an async iterable.
import {
  isAsyncIterable,
  isIterable,
  isObject,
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
   * `undefined` gives no signal. Anything else that isn't an `AbortSignal`
   * throws a `TypeError` when `Yielded.from` is called.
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
 * A sync source as an iterable: an iterable as one whose `[Symbol.iterator]()`
 * gives the iterator `Yielded.from` already got (`opened`), and any other
 * object as `Iterator.from` takes it, as an iterator. A primitive throws a
 * `TypeError`.
 */
export function toIterable(source: unknown): Iterable<unknown> {
  if (isIterable(source)) {
    const iterator = opened(source[Symbol.iterator](), Symbol.iterator);
    return { [Symbol.iterator]: () => iterator };
  }
  // `Iterator.from` reads its `next` once without checking it, so one that
  // isn't an iterator throws at its first read (#411).
  if (isObject(source)) return Iterator.from(source as Iterator<unknown>);
  throw new TypeError(
    `Yielded.from(source): source must be an iterable, an async iterable, an iterator or a Promise of one, but got ${describe(source)}`,
  );
}

/**
 * The `signal` option as the pipeline's `abortSignal`: an `AbortSignal` as it
 * is, and `undefined` as no signal. Anything else throws a `TypeError`, when
 * `Yielded.from` is called rather than once the pipeline runs.
 */
export function toAbortSignal(abortSignal: unknown): AbortSignal | undefined {
  if (abortSignal === undefined || abortSignal instanceof AbortSignal) {
    return abortSignal;
  }
  throw new TypeError(
    `Yielded.from(source, { signal }): signal must be an AbortSignal or undefined, but got ${describe(abortSignal)}`,
  );
}

/**
 * An async source as an async iterable: an async iterable as one whose
 * `[Symbol.asyncIterator]()` gives the iterator `Yielded.from` already got
 * (`opened`), and a `Promise` as one that awaits it, then reads what it
 * resolved to as `Yielded.from` would: a value that isn't a source rejects
 * with a `TypeError`.
 */
export function toAsyncIterable(
  source: AsyncIterable<unknown> | Promise<unknown>,
): AsyncIterable<unknown> {
  if (!isAsyncIterable(source)) return readResolved(source);
  const iterator = opened(source[Symbol.asyncIterator](), Symbol.asyncIterator);
  return { [Symbol.asyncIterator]: () => iterator };
}

/**
 * The iterator a source's `[Symbol.iterator]()` or `[Symbol.asyncIterator]()`
 * returned, which `Yielded.from` calls once, itself. It must be an object, as
 * `Iterator.from` checks: anything else throws a `TypeError` when
 * `Yielded.from` is called, rather than once the pipeline runs (#398).
 */
function opened<TIterator>(
  iterator: TIterator,
  method: typeof Symbol.iterator | typeof Symbol.asyncIterator,
): TIterator {
  if (isObject(iterator)) return iterator;
  throw new TypeError(
    `Yielded.from(source): source[${method.description}]() must return an object, but got ${describe(iterator)}`,
  );
}

async function* readResolved(promise: Promise<unknown>) {
  const resolved = await promise;
  yield* isAsyncIterable(resolved) ? resolved : toIterable(resolved);
}
