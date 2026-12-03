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
  /** Runs `resolver(generator, ...args)`, and closes the pipeline. */
  protected async resolve<TArgs extends any[], TReturn>(
    resolver: (
      generator: IYieldedAsyncGenerator<T>,
      ...args: TArgs
    ) => Promise<TReturn>,
    ...args: TArgs
  ): Promise<TReturn> {
    this.throwIfAborted();
    const aborted = this.#whenAborted();
    try {
      const running = resolver(this.generator, ...args);
      if (!aborted) return await running;
      // Once the abort wins, the run's own outcome has nowhere to go.
      running.catch(() => {});
      return await Promise.race([running, aborted.promise]);
    } finally {
      aborted?.stop();
      this.generator[Symbol.dispose]();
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
    const aborted = this.#whenAborted();
    try {
      while (true) {
        this.signal?.throwIfAborted();
        const pending = source.next();
        let result: IteratorResult<TItem>;
        if (aborted) {
          pending.catch(() => {});
          result = await Promise.race([pending, aborted.promise]);
        } else {
          result = await pending;
        }
        if (result.done) return;
        yield result.value;
      }
    } finally {
      aborted?.stop();
      close(source);
      this.generator[Symbol.dispose]();
    }
  }

  /** A promise that rejects with the signal's reason once it aborts. */
  #whenAborted() {
    const { signal } = this;
    if (!signal) return undefined;
    const { promise, reject } = Promise.withResolvers<never>();
    // It's only ever raced: don't report it as unhandled when nothing waits.
    promise.catch(() => {});
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    return {
      promise,
      stop: () => signal.removeEventListener("abort", onAbort),
    };
  }
}
