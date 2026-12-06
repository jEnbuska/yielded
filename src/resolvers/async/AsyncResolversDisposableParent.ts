import type { IYieldedAsyncGenerator } from "../../generators/async/types.ts";
import {
  close,
  ResolversDisposableParent,
} from "../ResolversDisposableParent.ts";

/**
 * The async and parallel flows' resolvers. The pipeline's signal is given to
 * `Yielded.from` for an async source, or to `awaited()` or `parallel()`, and
 * the source holds it. They reject with the signal's reason as soon as the
 * signal aborts, without waiting for the items in progress, and close the
 * pipeline from a later microtask, when no sync generator of it can be
 * running. The source stops reading once the signal
 * aborts, but never throws: the resolver does.
 */
export class AsyncResolversDisposableParent<
  T,
> extends ResolversDisposableParent<IYieldedAsyncGenerator<T>> {
  [Symbol.asyncDispose](): Promise<void> {
    return this.disposeAsync();
  }

  /** The runs waiting for the user's signal to abort (`#listenForAbort`). */
  readonly #waiting = new Set<(reason: unknown) => void>();

  #listening = false;

  /** Closes the pipeline and throws the signal's reason if it's aborted. */
  protected throwIfAborted(): void {
    try {
      this.signal.throwIfAborted();
    } catch (reason) {
      this.dispose();
      throw reason;
    }
  }

  /**
   * Runs `resolver` over the pipeline, read with `pull()`, and closes the
   * pipeline once it settles. It rejects with the signal's reason as soon as
   * the signal aborts, also while the resolver waits for one of its own
   * callbacks. Reads may overlap: the parallel flow's resolvers make several
   * at a time.
   */
  protected async resolve<TArgs extends any[], TReturn>(
    resolver: (
      generator: IYieldedAsyncGenerator<T>,
      ...args: TArgs
    ) => Promise<TReturn>,
    ...args: TArgs
  ): Promise<TReturn> {
    try {
      return await this.#abortable(() =>
        resolver(this.#pulled(this.generator), ...args),
      );
    } finally {
      this.dispose();
    }
  }

  /**
   * Iterates `source`, the end of the pipeline, with `pull()`, and closes it
   * and the pipeline once the iteration ends.
   */
  protected async *iterate<TItem>(
    source: IYieldedAsyncGenerator<TItem>,
  ): AsyncGenerator<TItem, void, undefined> {
    try {
      yield* this.#pulled(source);
    } finally {
      close(source);
      this.dispose();
    }
  }

  /**
   * `source.next()`, but it rejects with the signal's reason, and closes the
   * pipeline, as soon as the signal aborts.
   */
  protected pull<TItem>(
    source: AsyncIterator<TItem>,
  ): Promise<IteratorResult<TItem>> {
    return this.#abortable(() => source.next());
  }

  /** `source`, with every `next()` made with `pull()`. */
  #pulled<TItem>(
    source: IYieldedAsyncGenerator<TItem>,
  ): IYieldedAsyncGenerator<TItem> {
    return {
      next: () => this.pull(source),
      return: (value) => source.return(value),
      throw: (error) => source.throw(error),
      [Symbol.asyncIterator]() {
        return this;
      },
      async [Symbol.asyncDispose]() {
        await source.return(undefined);
      },
    };
  }

  /**
   * Runs `run`, but rejects with the signal's reason, and closes the
   * pipeline, if the signal aborts before it starts, while it runs or by the
   * time it settles.
   */
  async #abortable<TReturn>(run: () => Promise<TReturn>): Promise<TReturn> {
    this.throwIfAborted();
    const abortListener = this.#listenForAbort();
    try {
      const running = run();
      // Once the abort wins, the run's own outcome has nowhere to go.
      running.catch(() => {});
      const result = await Promise.race([running, abortListener.promise]);
      this.throwIfAborted();
      return result;
    } catch (error) {
      if (this.signal.aborted) this.dispose();
      throw error;
    } finally {
      abortListener.stop();
    }
  }

  /**
   * Listens for the user's signal's abort: `promise` rejects with its
   * reason, and `stop()` stops listening once the run ends. The resolver
   * reacts to the signal's `promise` once, and not for each run: a promise
   * keeps every reaction until it settles.
   */
  #listenForAbort() {
    const { signal } = this;
    if (!this.#listening) {
      this.#listening = true;
      signal.promise.catch(() => {
        try {
          signal.throwIfAborted();
        } catch (reason) {
          for (const reject of this.#waiting) reject(reason);
        }
      });
    }
    const { promise, reject } = Promise.withResolvers<never>();
    // It's only ever raced: don't report it as unhandled when nothing waits.
    promise.catch(() => {});
    this.#waiting.add(reject);
    const stopListening = signal.listen();
    return {
      promise,
      stop: () => {
        this.#waiting.delete(reject);
        stopListening();
      },
    };
  }
}
