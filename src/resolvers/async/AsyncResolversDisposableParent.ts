import type { IYieldedAsyncGenerator } from "../../generators/async/types.ts";
import {
  close,
  ResolversDisposableParent,
} from "../ResolversDisposableParent.ts";

/**
 * The async and parallel flows' resolvers. They reject with the signal's
 * reason as soon as the signal aborts, without waiting for the items in
 * progress, and close the pipeline from a later microtask, when no sync
 * generator of it can be running.
 */
export class AsyncResolversDisposableParent<
  T,
> extends ResolversDisposableParent<IYieldedAsyncGenerator<T>> {
  /** Returns the last step, waiting for it, then closes the pipeline. */
  async [Symbol.asyncDispose](): Promise<void> {
    await this.generator.return();
    this[Symbol.dispose]();
  }

  /** Runs `resolver(generator, ...args)`, and closes the pipeline. */
  protected async resolve<TArgs extends any[], TReturn>(
    resolver: (
      generator: IYieldedAsyncGenerator<T>,
      ...args: TArgs
    ) => Promise<TReturn>,
    ...args: TArgs
  ): Promise<TReturn> {
    this.throwIfAborted();
    const abortListener = this.#listenForAbort();
    try {
      const running = resolver(this.generator, ...args);
      if (!abortListener) return await running;
      // Once the abort wins, the run's own outcome has nowhere to go.
      running.catch(() => {});
      return await Promise.race([running, abortListener.promise]);
    } finally {
      abortListener?.stop();
      this[Symbol.dispose]();
    }
  }

  /**
   * Iterates `source`, the end of the pipeline, and closes it and the
   * pipeline once the iteration ends.
   */
  protected async *iterate<TItem>(
    source: AsyncIterator<TItem>,
  ): AsyncGenerator<TItem, void, undefined> {
    this.throwIfAborted();
    const abortListener = this.#listenForAbort();
    try {
      while (true) {
        this.signal?.throwIfAborted();
        const pending = source.next();
        let result: IteratorResult<TItem>;
        if (abortListener) {
          pending.catch(() => {});
          result = await Promise.race([pending, abortListener.promise]);
        } else {
          result = await pending;
        }
        if (result.done) return;
        yield result.value;
      }
    } finally {
      abortListener?.stop();
      close(source);
      this[Symbol.dispose]();
    }
  }

  /**
   * Listens for the signal's abort: `promise` rejects with its reason, and
   * `stop()` removes the listener once the run ends.
   */
  #listenForAbort() {
    const { signal } = this;
    if (!signal) return undefined;
    const { promise, reject } = Promise.withResolvers<never>();
    // It's only ever raced: don't report it as unhandled when nothing waits.
    promise.catch(() => {});
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort);
    return {
      promise,
      stop: () => signal.removeEventListener("abort", onAbort),
    };
  }
}
