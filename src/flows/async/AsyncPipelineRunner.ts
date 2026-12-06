import type { IYieldedAsyncGenerator } from "./generatorTypes.ts";
import { abortable, iterateAbortable } from "../../pipeline/abortable.ts";
import { PipelineRunner } from "../../pipeline/PipelineRunner.ts";

/**
 * Runs an async pipeline for its resolvers, which reject with the signal's reason if it has
 * aborted before they run or by the time they settle, and as soon as it
 * aborts while they run (`abortable`). The `PipelineSignal` stops the steps and
 * the source: the resolver closes the pipeline once it settles.
 */
export class AsyncPipelineRunner<T> extends PipelineRunner<
  IYieldedAsyncGenerator<T>
> {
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
      return await abortable(this.signal, () =>
        resolver(this.generator, ...args),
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
      const result = await abortable(this.signal, () => this.generator.next());
      if (result.done) this.dispose();
      return result;
    } catch (error) {
      this.dispose();
      throw error;
    }
  }
}
