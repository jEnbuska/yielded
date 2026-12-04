const done = { done: true, value: undefined } as const;

/**
 * Iterates `iterable` until `signal` aborts. Once it has, the next `next()`
 * closes `iterable` and ends instead of reading on, and an item whose read
 * finished after the abort is dropped. Without a signal it's `iterable`
 * itself, so a pipeline without one pays nothing for it.
 *
 * An operator iterates its input through it, so a step that was waiting when
 * the signal aborted, or that a `parallel(n)` after it pulls again, calls no
 * callback and reads nothing more. The operator reads the signal when it
 * runs: `awaited()` or `parallel()` may give it after the operator is built.
 */
export function untilAborted<T>(
  iterable: Iterable<T>,
  signal: AbortSignal | undefined,
): Iterable<T> {
  if (!signal) return iterable;
  return new UntilAborted(iterable[Symbol.iterator](), signal);
}

/**
 * {@link untilAborted}, for what `for await` reads: an async iterable, or a
 * sync one, such as `flatMap`'s inner iterable.
 */
export function untilAbortedAsync<T>(
  iterable: AsyncIterable<T> | Iterable<T>,
  signal: AbortSignal | undefined,
): AsyncIterable<T> | Iterable<T> {
  if (!signal) return iterable;
  if (Symbol.asyncIterator in iterable) {
    return new UntilAbortedAsync(iterable[Symbol.asyncIterator](), signal);
  }
  return new UntilAborted(iterable[Symbol.iterator](), signal);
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
