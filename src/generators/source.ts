import type { IYieldedAsyncGenerator } from "./async/types.ts";
import type { IYieldedSyncGenerator } from "./sync/types.ts";
import type { PipeSignal } from "../general/PipeSignal.ts";

const done = { done: true, value: undefined } as const;

/**
 * A pipeline's source, which only `Yielded.from` makes and knows: the steps
 * after it see a generator, and the pipeline's `PipeSignal`, whose `abort()`
 * closes it.
 *
 * Once the `PipeSignal` has aborted, it stops: it closes the source's
 * iterator and ends, so nothing is read from the source after the abort. It
 * doesn't throw: the resolver does. The async source also drops an item
 * whose read was in progress when the signal aborted.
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

  /** The pipeline's `PipeSignal`, from `Yielded.from`. */
  readonly #signal: PipeSignal;

  #closed = false;

  constructor(iterable: Iterable<T>, signal: PipeSignal) {
    super();
    this.#iterator = iterable[Symbol.iterator]();
    this.#signal = signal;
  }

  next(): IteratorResult<T, void> {
    if (this.#signal.aborted) return this.return();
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
 * iterator is closed, including one called while another is closing it,
 * unless a read of it hasn't settled: an early stop doesn't wait on a read
 * that may never come.
 */
export class AsyncSource<T> implements IYieldedAsyncGenerator<T> {
  readonly #iterator: AsyncIterator<T>;

  /** The pipeline's `PipeSignal`, from `Yielded.from`. */
  readonly #signal: PipeSignal;

  /** Settles once the source's iterator is closed, or once it ended. */
  #closed?: Promise<unknown>;

  /** How many reads of the source's iterator haven't settled. */
  #reading = 0;

  constructor(iterable: AsyncIterable<T>, signal: PipeSignal) {
    this.#iterator = iterable[Symbol.asyncIterator]();
    this.#signal = signal;
  }

  [Symbol.asyncIterator]() {
    return this;
  }

  async next(): Promise<IteratorResult<T, void>> {
    if (this.#closed || this.#signal.aborted) return this.return();
    this.#reading++;
    try {
      const result = await this.#iterator.next();
      if (result.done) this.#closed = Promise.resolve();
      // The read was in progress when the signal aborted: drop what it gave.
      else if (this.#signal.aborted) return this.return();
      return result;
    } catch (error) {
      this.#closed = Promise.resolve();
      throw error;
    } finally {
      this.#reading--;
    }
  }

  async return(): Promise<IteratorResult<T, void>> {
    this.#closed ??= Promise.resolve(this.#iterator.return?.());
    // An async generator closes only once its reads in progress settle, and
    // one may never: then it doesn't wait, and an error from closing is lost.
    if (this.#reading) {
      this.#closed.catch(() => {});
      return done;
    }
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
