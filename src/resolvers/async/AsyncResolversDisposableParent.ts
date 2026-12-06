import type { IYieldedAsyncGenerator } from "../../generators/async/types.ts";
import { abortable, iterateAbortable } from "../abortable.ts";
import { ResolversDisposableParent } from "../ResolversDisposableParent.ts";

/**
 * The async flow's resolvers. They reject with the signal's reason if it has
 * aborted before they run or by the time they settle, and as soon as it
 * aborts while they run (`abortable`). The `PipeSignal` stops the steps and
 * the source: the resolver closes the pipeline once it settles.
 */
export class AsyncResolversDisposableParent<
  T,
> extends ResolversDisposableParent<IYieldedAsyncGenerator<T>> {
  [Symbol.asyncDispose](): Promise<void> {
    return this.disposeAsync();
  }

  /**
   * Runs `resolver` over the pipeline, with `abortable`, and closes the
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
      return await abortable(
        this.signal,
        () => this.dispose(),
        () => resolver(this.generator, ...args),
      );
    } finally {
      this.dispose();
    }
  }

  /** Iterates the pipeline with `iterateAbortable`. */
  protected iterate(): AsyncGenerator<T, void, undefined> {
    return iterateAbortable(this.signal, () => this.dispose(), this.generator);
  }

  /**
   * The pipeline's `next()`, with `abortable`. It closes the pipeline once
   * it's done or fails, which stops listening to the user's signal.
   */
  protected async pull(): Promise<IteratorResult<T>> {
    try {
      const result = await abortable(
        this.signal,
        () => this.dispose(),
        () => this.generator.next(),
      );
      if (result.done) this.dispose();
      return result;
    } catch (error) {
      this.dispose();
      throw error;
    }
  }
}
