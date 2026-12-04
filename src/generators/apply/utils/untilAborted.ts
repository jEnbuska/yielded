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
 * calls no callback and reads nothing more.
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

/**
 * {@link untilAborted}, for what `for await` reads: an async iterable, or a
 * sync one, such as `flatMap`'s inner iterable, which stays sync so that
 * `for await` still awaits its items.
 */
export function untilAbortedAsync<T>(
  iterable: AsyncIterable<T>,
  pipeline: IYieldedSignalHolder | undefined,
): AsyncIterable<T>;
export function untilAbortedAsync<T>(
  iterable: AsyncIterable<T> | Iterable<T>,
  pipeline: IYieldedSignalHolder | undefined,
): AsyncIterable<T> | Iterable<T>;
export function untilAbortedAsync<T>(
  iterable: AsyncIterable<T> | Iterable<T>,
  pipeline: IYieldedSignalHolder | undefined,
): AsyncIterable<T> | Iterable<T> {
  if (!(Symbol.asyncIterator in iterable)) {
    return untilAborted(iterable, pipeline);
  }
  return {
    [Symbol.asyncIterator]() {
      const signal = pipeline?.signal;
      const iterator = iterable[Symbol.asyncIterator]();
      return signal ? new UntilAbortedAsync(iterator, signal) : iterator;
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

class UntilAbortedAsync<T> implements AsyncIterableIterator<
  T,
  undefined,
  undefined
> {
  readonly #iterator: AsyncIterator<T>;

  readonly #signal: AbortSignal;

  #closed = false;

  constructor(iterator: AsyncIterator<T>, signal: AbortSignal) {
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
