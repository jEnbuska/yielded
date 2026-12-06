import type { PipeSignal } from "../../../general/PipeSignal.ts";

const done = { done: true, value: undefined } as const;

/**
 * Iterates `iterable` until the pipeline's signal aborts. Once it has, the
 * next `next()` closes `iterable` and ends instead of reading on, and an item
 * whose read finished after the abort is dropped.
 *
 *
 * The pipeline wraps an operator's input in it, so a step that was waiting
 * when the signal aborted, or that a `parallel(n)` after it pulls again,
 * calls no callback and reads nothing more. `untilAbortedAsync` is its async
 * twin.
 */
export function untilAborted<T>(
  iterable: Iterable<T>,
  signal: PipeSignal,
): Iterable<T> {
  return {
    [Symbol.iterator]() {
      const iterator = iterable[Symbol.iterator]();
      return new UntilAborted(iterator, signal);
    },
  };
}

class UntilAborted<T> extends Iterator<T, undefined, undefined> {
  readonly #iterator: Iterator<T>;

  readonly #signal: PipeSignal;

  #closed = false;

  constructor(iterator: Iterator<T>, signal: PipeSignal) {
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
