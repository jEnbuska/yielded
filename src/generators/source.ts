import type { IYieldedAsyncGenerator } from "./async/types.ts";
import type { IYieldedSyncGenerator } from "./sync/types.ts";

const done = { done: true, value: undefined } as const;

/**
 * A pipeline's source, which `Yielded.from` makes: the first step of the
 * pipeline, shared by every step after it, with the signal given to `from`.
 *
 * Once the signal has aborted, it stops: it closes the source's iterator and
 * ends, so no step reads from the source after the abort. It doesn't throw:
 * the resolver does (see ResolversDisposableParent).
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
  readonly signal?: AbortSignal;

  readonly #iterator: Iterator<T>;

  #closed = false;

  constructor(iterable: Iterable<T>, signal: AbortSignal | undefined) {
    super();
    this.#iterator = iterable[Symbol.iterator]();
    this.signal = signal;
  }

  next(): IteratorResult<T, void> {
    if (this.#closed || this.signal?.aborted) return this.return();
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
    if (!this.#closed) {
      this.#closed = true;
      this.#iterator.return?.();
    }
    return done;
  }

  override throw(error: unknown): IteratorResult<T, void> {
    this.return();
    throw error;
  }
}

/**
 * The async flow's `SyncSource`. Every `return()` waits until the source's
 * iterator is closed, including one called while another is closing it.
 */
export class AsyncSource<T> implements IYieldedAsyncGenerator<T> {
  readonly signal?: AbortSignal;

  readonly #iterator: AsyncIterator<T>;

  /** Settles once the source's iterator is closed, or once it ended. */
  #closed?: Promise<unknown>;

  constructor(iterable: AsyncIterable<T>, signal: AbortSignal | undefined) {
    this.#iterator = iterable[Symbol.asyncIterator]();
    this.signal = signal;
  }

  [Symbol.asyncIterator]() {
    return this;
  }

  async next(): Promise<IteratorResult<T, void>> {
    if (this.#closed || this.signal?.aborted) return this.return();
    try {
      const result = await this.#iterator.next();
      if (result.done) this.#closed = Promise.resolve();
      return result;
    } catch (error) {
      this.#closed = Promise.resolve();
      throw error;
    }
  }

  async return(): Promise<IteratorResult<T, void>> {
    this.#closed ??= Promise.resolve(this.#iterator.return?.());
    await this.#closed;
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

/** A pipeline's source, sync or async. */
export type IYieldedSource = SyncSource<unknown> | AsyncSource<unknown>;
