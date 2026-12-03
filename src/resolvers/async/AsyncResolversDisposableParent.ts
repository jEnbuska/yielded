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
  [Symbol.asyncDispose](): Promise<void> {
    return this.disposeAsync();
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
      this.dispose();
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
    try {
      while (true) {
        const result = await this.pull(source);
        if (result.done) return;
        yield result.value;
      }
    } finally {
      close(source);
      this.dispose();
    }
  }

  /**
   * `source.next()`, but it rejects with the signal's reason as soon as the
   * signal aborts, and closes the pipeline then.
   */
  protected async pull<TItem>(
    source: AsyncIterator<TItem>,
  ): Promise<IteratorResult<TItem>> {
    this.throwIfAborted();
    const abortListener = this.#listenForAbort();
    const pending = source.next();
    if (!abortListener) return pending;
    // Once the abort wins, the read's own outcome has nowhere to go.
    pending.catch(() => {});
    try {
      return await Promise.race([pending, abortListener.promise]);
    } catch (error) {
      if (this.signal?.aborted) this.dispose();
      throw error;
    } finally {
      abortListener.stop();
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
