import type { IPipelineSignal } from "../../pipeline/PipelineSignal.ts";
import { ignoreError } from "../../utils/ignoreError.ts";
import type { IYieldedAsyncGenerator } from "./types.ts";
import { doneResult } from "../../utils/doneResult.ts";

/**
 * The async flow's `SyncSource`. Every `return()` waits until the source's
 * iterator is closed, including one called while another is closing it,
 * unless a read of it hasn't settled: an early stop doesn't wait on a read
 * that may never come.
 */
export class AsyncSource<T> implements IYieldedAsyncGenerator<T> {
  readonly #iterator: AsyncIterator<T>;

  /** The pipeline's `IPipelineSignal`, from `Yielded.from`. */
  readonly #signal: IPipelineSignal;

  /** Settles once the source's iterator is closed, or once it ended. */
  #closed?: Promise<unknown>;

  /** How many reads of the source's iterator haven't settled. */
  #reading = 0;

  constructor(iterable: AsyncIterable<T>, signal: IPipelineSignal) {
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
      this.#closed.catch(ignoreError);
      return doneResult();
    }
    await this.#closed;
    return doneResult();
  }

  async throw(error: unknown): Promise<IteratorResult<T, void>> {
    await this.return();
    throw error;
  }

  async [Symbol.asyncDispose]() {
    await this.return();
  }
}
