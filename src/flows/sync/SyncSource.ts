import type { IYieldedSyncGenerator } from "./types.ts";
import { withMethodsOf } from "./withMethodsOf.ts";

/**
 * The sync flow's source: `Iterator.from(source)`, where a native chain
 * starts (#411). It returns an iterator that inherits from
 * `Iterator.prototype` (an array's, a Set's, a string's, a generator) as it
 * is, and wraps any other in an iterator with `next()` and `return()`, which
 * read the source's `next` once. The steps after it are native helpers or
 * shaped like them, so a stop calls `return()` down the chain, on what it
 * read, as natively.
 *
 * With the user's `abortSignal`, the source stops at the abort: its next read
 * closes it and throws the signal's reason, so every read of the pipeline
 * after the abort throws it. That's the one thing the sync flow adds to the
 * language.
 */
export function syncSource<T>(
  source: Iterable<T> | Iterator<T>,
  abortSignal: AbortSignal | undefined,
): IYieldedSyncGenerator<T> {
  const iterator = Iterator.from(source) as IYieldedSyncGenerator<T>;
  return abortSignal ? stopsAtAbort(iterator, abortSignal) : iterator;
}

/**
 * `iterator`, whose next read once `abortSignal` has aborted closes it and
 * throws the reason. It reads `iterator.next` once, as `Iterator.from` does,
 * and has `iterator`'s `return()` and `throw()` where it has them.
 */
function stopsAtAbort<T>(
  iterator: IYieldedSyncGenerator<T>,
  abortSignal: AbortSignal,
): IYieldedSyncGenerator<T> {
  const next = iterator.next;
  const stopping = Object.create(Iterator.prototype, {
    next: {
      value() {
        if (abortSignal.aborted) {
          iterator.return?.();
          abortSignal.throwIfAborted();
        }
        return next.call(iterator);
      },
    },
  });
  return withMethodsOf(stopping, iterator);
}
