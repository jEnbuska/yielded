import type { IYieldedAsyncGenerator } from "./async/types.ts";
import type { IYieldedSyncGenerator } from "./sync/types.ts";

const done = { done: true, value: undefined } as const;

/**
 * A pipeline's source, which `Yielded.from` makes. Before every read, it
 * throws the signal's reason if the signal has aborted, which closes every
 * step on its way to the resolver. In the sync flow, that's the only abort
 * check while the pipeline runs (see SyncResolversDisposableParent).
 *
 * It isn't a generator, because a generator that hasn't started doesn't
 * close what it wraps when it's returned. `return()` closes the source's
 * iterator even when nothing was read, and only once: not again after the
 * source ended or threw.
 */
export class SyncSource<T>
  extends Iterator<T, void, void>
  implements IYieldedSyncGenerator<T>
{
  readonly #iterator: Iterator<T>;

  readonly #signal?: AbortSignal;

  #closed = false;

  constructor(iterable: Iterable<T>, signal: AbortSignal | undefined) {
    super();
    this.#iterator = iterable[Symbol.iterator]();
    this.#signal = signal;
  }

  next(): IteratorResult<T, void> {
    if (this.#closed) return done;
    if (this.#signal?.aborted) {
      this.return();
      throw this.#signal.reason;
    }
    try {
      const result = this.#iterator.next();
      if (result.done) this.#closed = true;
      return result;
    } catch (error) {
      this.#closed = true;
      throw error;
    }
  }

  override return(): IteratorResult<T, void> {
    if (this.#closed) return done;
    this.#closed = true;
    this.#iterator.return?.();
    return done;
  }

  override throw(error: unknown): IteratorResult<T, void> {
    this.return();
    throw error;
  }
}

/** The async flow's `SyncSource`. */
export class AsyncSource<T> implements IYieldedAsyncGenerator<T> {
  readonly #iterator: AsyncIterator<T>;

  readonly #signal?: AbortSignal;

  #closed = false;

  constructor(iterable: AsyncIterable<T>, signal: AbortSignal | undefined) {
    this.#iterator = iterable[Symbol.asyncIterator]();
    this.#signal = signal;
  }

  [Symbol.asyncIterator]() {
    return this;
  }

  async next(): Promise<IteratorResult<T, void>> {
    if (this.#closed) return done;
    if (this.#signal?.aborted) {
      await this.return();
      throw this.#signal.reason;
    }
    try {
      const result = await this.#iterator.next();
      if (result.done) this.#closed = true;
      return result;
    } catch (error) {
      this.#closed = true;
      throw error;
    }
  }

  async return(): Promise<IteratorResult<T, void>> {
    if (this.#closed) return done;
    this.#closed = true;
    await this.#iterator.return?.();
    return done;
  }

  async throw(error: unknown): Promise<IteratorResult<T, void>> {
    await this.return();
    throw error;
  }

  async [Symbol.asyncDispose]() {
    await this.return();
  }
}
