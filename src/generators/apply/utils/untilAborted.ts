import type { IYieldedSignalHolder } from "../../source.ts";

const done = { done: true, value: undefined } as const;

/**
 * Iterates `iterable` until the pipeline's signal aborts, or until the
 * pipeline stops (see `PipelineStop`). Once it has, the next `next()` closes
 * `iterable` and ends instead of reading on, and an item whose read finished
 * after the abort or the stop is dropped.
 *
 * It reads the signal when iteration starts, not when it's called: a step is
 * built before an `awaited()` or `parallel()` after it may give the signal.
 * Without a signal, and without a `parallel()` that reads ahead from the
 * pipeline's async steps, iterating it is iterating `iterable` itself, so such
 * a pipeline pays nothing per item.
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
      const iterator = iterable[Symbol.iterator]();
      return isStoppable(pipeline)
        ? new UntilAborted(iterator, pipeline)
        : iterator;
    },
  };
}

/**
 * Whether `pipeline` can stop a step: it has a signal, or a `parallel()` reads
 * ahead from its async steps. Read when iteration starts.
 */
export function isStoppable(
  pipeline: IYieldedSignalHolder | undefined,
): pipeline is IYieldedSignalHolder {
  return Boolean(pipeline?.signal || pipeline?.pipelineStop.readAhead);
}

/** Whether the pipeline's signal has aborted, or the pipeline has stopped. */
export function isStopped(pipeline: IYieldedSignalHolder): boolean {
  return Boolean(pipeline.signal?.aborted || pipeline.pipelineStop.stopped);
}

class UntilAborted<T> extends Iterator<T, undefined, undefined> {
  readonly #iterator: Iterator<T>;

  readonly #pipeline: IYieldedSignalHolder;

  #closed = false;

  constructor(iterator: Iterator<T>, pipeline: IYieldedSignalHolder) {
    super();
    this.#iterator = iterator;
    this.#pipeline = pipeline;
  }

  next(): IteratorResult<T, undefined> {
    if (this.#closed || isStopped(this.#pipeline)) return this.return();
    const result = this.#iterator.next();
    if (result.done) {
      this.#closed = true;
      return done;
    }
    if (isStopped(this.#pipeline)) return this.return();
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
