import type { IYieldedSignalHolder } from "../../source.ts";

const done = { done: true, value: undefined } as const;

/**
 * Iterates `iterable` until the pipeline's signal aborts. Once it has, the
 * next `next()` closes `iterable` and ends instead of reading on, and an item
 * whose read finished after the abort is dropped.
 *
 * It reads the signal when iteration starts, not when it's called: a step is
 * built before an `awaited()` or `parallel()` after it may give the signal.
 * Without a signal, iterating it is iterating `iterable` itself, so a pipeline
 * without one pays nothing per item.
 *
 * The pipeline wraps an operator's input in it, so a step that was waiting
 * when the signal aborted, or that a `parallel(n)` after it pulls again,
 * calls no callback and reads nothing more. `untilAbortedAsync` is its async
 * twin.
 */
export function untilAborted<T>(
  iterable: Iterable<T>,
  pipeline: IYieldedSignalHolder | undefined,
): Iterable<T> {
  return {
    [Symbol.iterator]() {
      const signal = pipeline?.signal;
      const iterator = iterable[Symbol.iterator]();
      return signal ? new UntilAborted(iterator, signal) : iterator;
    },
  };
}

class UntilAborted<T> extends Iterator<T, undefined, undefined> {
  readonly #iterator: Iterator<T>;

  readonly #signal: AbortSignal;

  #closed = false;

  constructor(iterator: Iterator<T>, signal: AbortSignal) {
    super();
    this.#iterator = iterator;
    this.#signal = signal;
  }

  next(): IteratorResult<T, undefined> {
    if (this.#closed || this.#signal.aborted) return this.return();
    const result = this.#iterator.next();
    if (result.done) {
      this.#closed = true;
      return done;
    }
    if (this.#signal.aborted) return this.return();
    return result;
  }

  override return(): IteratorResult<T, undefined> {
    if (!this.#closed) {
      this.#closed = true;
      this.#iterator.return?.();
    }
    return done;
  }
}
