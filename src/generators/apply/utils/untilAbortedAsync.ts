import type { IYieldedSignalHolder } from "../../source.ts";
import { isStoppable, isStopped, untilAborted } from "./untilAborted.ts";

const done = { done: true, value: undefined } as const;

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
      const iterator = iterable[Symbol.asyncIterator]();
      return isStoppable(pipeline)
        ? new UntilAbortedAsync(iterator, pipeline)
        : iterator;
    },
  };
}

class UntilAbortedAsync<T> implements AsyncIterableIterator<
  T,
  undefined,
  undefined
> {
  readonly #iterator: AsyncIterator<T>;

  readonly #pipeline: IYieldedSignalHolder;

  #closed = false;

  constructor(iterator: AsyncIterator<T>, pipeline: IYieldedSignalHolder) {
    this.#iterator = iterator;
    this.#pipeline = pipeline;
  }

  [Symbol.asyncIterator]() {
    return this;
  }

  async next(): Promise<IteratorResult<T, undefined>> {
    if (this.#closed || isStopped(this.#pipeline)) return this.return();
    const result = await this.#iterator.next();
    if (result.done) {
      this.#closed = true;
      return done;
    }
    if (isStopped(this.#pipeline)) return this.return();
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
