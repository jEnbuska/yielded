import type { IPipelineSignal } from "../../pipeline/PipelineSignal.ts";
import { doneResult } from "../../utils/doneResult.ts";

/**
 * Iterates `iterable` until the pipeline's signal aborts. Once it has, the
 * next `next()` closes `iterable` and ends instead of reading on, and an item
 * whose read finished after the abort is dropped.
 *
 * The pipeline wraps an operator's input in it, so a step that was waiting
 * when the signal aborted, or that a `parallel(n)` after it pulls again,
 * calls no callback and reads nothing more. `untilAbortedAsync` is its async
 * twin.
 */
export function untilAborted<T>(
  iterable: Iterable<T>,
  signal: IPipelineSignal,
): Iterable<T> {
  return new UntilAborted(iterable[Symbol.iterator](), signal);
}

class UntilAborted<T> extends Iterator<T, undefined, undefined> {
  readonly #iterator: Iterator<T>;

  readonly #signal: IPipelineSignal;

  #closed = false;

  constructor(iterator: Iterator<T>, signal: IPipelineSignal) {
    super();
    this.#iterator = iterator;
    this.#signal = signal;
  }

  next(): IteratorResult<T, undefined> {
    if (this.#closed || this.#signal.aborted) return this.return();
    const result = this.#iterator.next();
    if (result.done) {
      this.#closed = true;
      return doneResult();
    }
    if (this.#signal.aborted) return this.return();
    return result;
  }

  override return(): IteratorResult<T, undefined> {
    if (!this.#closed) {
      this.#closed = true;
      this.#iterator.return?.();
    }
    return doneResult();
  }
}
