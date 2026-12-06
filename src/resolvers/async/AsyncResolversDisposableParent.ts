import type { IYieldedAsyncGenerator } from "../../generators/async/types.ts";
import {
  close,
  ResolversDisposableParent,
} from "../ResolversDisposableParent.ts";

/**
 * The async and parallel flows' resolvers. They reject with the signal's
 * reason if it has aborted before they run or by the time they settle, and
 * as soon as it aborts while they run, without waiting for the items in
 * progress. The `PipeSignal` stops the steps and the source: the resolver
 * closes the pipeline once it settles.
 */
export class AsyncResolversDisposableParent<
  T,
> extends ResolversDisposableParent<IYieldedAsyncGenerator<T>> {
  [Symbol.asyncDispose](): Promise<void> {
    return this.disposeAsync();
  }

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
   * Runs `resolver` over the pipeline, with `#abortable()`, and closes the
   * pipeline once it settles.
   */
  protected async resolve<TArgs extends any[], TReturn>(
    resolver: (
      generator: IYieldedAsyncGenerator<T>,
      ...args: TArgs
    ) => Promise<TReturn>,
    ...args: TArgs
  ): Promise<TReturn> {
    try {
      return await this.#abortable(() => resolver(this.generator, ...args));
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

  /** `source.next()`, with `#abortable()`. */
  protected pull<TItem>(
    source: AsyncIterator<TItem>,
  ): Promise<IteratorResult<TItem>> {
    return this.#abortable(() => source.next());
  }

  /**
   * Runs `run`, but rejects with the signal's reason, and closes the
   * pipeline, if the signal aborts before it starts, while it runs or by the
   * time it settles.
   */
  async #abortable<TReturn>(run: () => Promise<TReturn>): Promise<TReturn> {
    this.throwIfAborted();
    const aborted = this.signal.listen();
    try {
      const running = run();
      // Once the abort wins, the run's own outcome has nowhere to go.
      running.catch(() => {});
      const result = await Promise.race([running, aborted.promise]);
      this.throwIfAborted();
      return result;
    } catch (error) {
      if (this.signal.aborted) this.dispose();
      throw error;
    } finally {
      aborted.stop();
    }
  }
}
