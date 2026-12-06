import type { PipeSignal } from "../../../general/PipeSignal.ts";
import { untilAborted } from "./untilAborted.ts";

const done = { done: true, value: undefined } as const;

/**
 * {@link untilAborted}, for what `for await` reads: an async iterable, or a
 * sync one, such as `flatMap`'s inner iterable, which stays sync so that
 * `for await` still awaits its items.
 */
export function untilAbortedAsync<T>(
  iterable: AsyncIterable<T>,
  signal: PipeSignal,
): AsyncIterable<T>;
export function untilAbortedAsync<T>(
  iterable: AsyncIterable<T> | Iterable<T>,
  signal: PipeSignal,
): AsyncIterable<T> | Iterable<T>;
export function untilAbortedAsync<T>(
  iterable: AsyncIterable<T> | Iterable<T>,
  signal: PipeSignal,
): AsyncIterable<T> | Iterable<T> {
  if (!(Symbol.asyncIterator in iterable)) {
    return untilAborted(iterable, signal);
  }
  return new UntilAbortedAsync(iterable[Symbol.asyncIterator](), signal);
}

/**
 * `iterator`, closed once the signal aborts, for a step waiting on a
 * callback that may never settle (#269): the step it reads, an async
 * generator waiting at a `yield`, closes at once, and closes what it reads
 * in turn. Only a step's input needs it: `flatMap` closes its inner
 * iterables itself, and each would keep a reaction until the abort.
 */
export function closeAtAbort<TIterator extends AsyncIterator<unknown>>(
  iterator: TIterator,
  signal: PipeSignal,
): TIterator {
  signal.promise.catch(() => {
    iterator.return?.()?.catch(() => {});
  });
  return iterator;
}

class UntilAbortedAsync<T> implements AsyncIterableIterator<
  T,
  undefined,
  undefined
> {
  readonly #iterator: AsyncIterator<T>;

  readonly #signal: PipeSignal;

  #closed = false;

  constructor(iterator: AsyncIterator<T>, signal: PipeSignal) {
    this.#iterator = iterator;
    this.#signal = signal;
  }

  [Symbol.asyncIterator]() {
    return this;
  }

  async next(): Promise<IteratorResult<T, undefined>> {
    if (this.#closed || this.#signal.aborted) return this.return();
    const result = await this.#iterator.next();
    if (result.done) {
      this.#closed = true;
      return done;
    }
    if (this.#signal.aborted) return this.return();
    return result;
  }

  async return(): Promise<IteratorResult<T, undefined>> {
    if (!this.#closed) {
      this.#closed = true;
      await this.#iterator.return?.();
    }
    return done;
  }
}
