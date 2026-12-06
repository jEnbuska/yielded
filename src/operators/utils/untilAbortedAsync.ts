import {
  type IPipelineSignal,
  whenAborted,
} from "../../pipeline/PipelineSignal.ts";
import { untilAborted } from "./untilAborted.ts";
import { ignoreError } from "../../utils/ignoreError.ts";
import { doneResult } from "../../utils/doneResult.ts";

/**
 * {@link untilAborted}, for what `for await` reads: an async iterable, or a
 * sync one, such as `flatMap`'s inner iterable, which stays sync so that
 * `for await` still awaits its items.
 */
export function untilAbortedAsync<T>(
  iterable: AsyncIterable<T>,
  signal: IPipelineSignal,
): AsyncIterable<T>;
export function untilAbortedAsync<T>(
  iterable: AsyncIterable<T> | Iterable<T>,
  signal: IPipelineSignal,
): AsyncIterable<T> | Iterable<T>;
export function untilAbortedAsync<T>(
  iterable: AsyncIterable<T> | Iterable<T>,
  signal: IPipelineSignal,
): AsyncIterable<T> | Iterable<T> {
  if (!(Symbol.asyncIterator in iterable)) {
    return untilAborted(iterable, signal);
  }
  return new UntilAbortedAsync(iterable[Symbol.asyncIterator](), signal);
}

class UntilAbortedAsync<T> implements AsyncIterableIterator<
  T,
  undefined,
  undefined
> {
  readonly #iterator: AsyncIterator<T>;

  readonly #signal: IPipelineSignal;

  #closed = false;

  /** Stops `whenAborted` from closing it, once it's closed. */
  #stop?: () => void;

  constructor(iterator: AsyncIterator<T>, signal: IPipelineSignal) {
    this.#iterator = iterator;
    this.#signal = signal;
  }

  [Symbol.asyncIterator]() {
    return this;
  }

  async next(): Promise<IteratorResult<T, undefined>> {
    // Closes what it reads once the signal aborts, also while the step
    // that reads it waits on a callback that never settles (#269): waiting
    // at a `yield`, it closes at once, and closes what it reads in turn.
    this.#stop ??= whenAborted(this.#signal, () => {
      this.return().catch(ignoreError);
    });
    if (this.#closed || this.#signal.aborted) return this.return();
    const result = await this.#iterator.next();
    if (result.done) {
      this.#closed = true;
      this.#stop();
      return doneResult();
    }
    if (this.#signal.aborted) return this.return();
    return result;
  }

  async return(): Promise<IteratorResult<T, undefined>> {
    this.#stop?.();
    if (!this.#closed) {
      this.#closed = true;
      await this.#iterator.return?.();
    }
    return doneResult();
  }
}
