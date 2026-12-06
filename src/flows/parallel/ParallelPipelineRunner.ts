import type { IYieldedParallelGenerator } from "./generatorTypes.ts";
import { abortable, iterateAbortable } from "../../pipeline/abortable.ts";
import { PipelineRunner } from "../../pipeline/PipelineRunner.ts";

/**
 * Runs a parallel pipeline for its resolvers, with `ParallelGeneratorResolver`.
 * Like the async flow's, they reject with the signal's reason
 * if it has aborted before they run or by the time they settle, and as soon
 * as it aborts while they run (`abortable`).
 */
export class ParallelPipelineRunner<T> extends PipelineRunner<
  IYieldedParallelGenerator<T>
> {
  [Symbol.asyncDispose](): Promise<void> {
    return this.disposeAsync();
  }

  /**
   * Runs `run` over the pipeline, with `abortable`, and closes the pipeline
   * once it settles.
   */
  protected async resolve<TReturn>(
    run: (generator: IYieldedParallelGenerator<T>) => Promise<TReturn>,
  ): Promise<TReturn> {
    try {
      return await abortable(this.signal, () => run(this.generator));
    } finally {
      this.dispose();
    }
  }

  /** Iterates `iterator`, the pipeline in order, with `iterateAbortable`. */
  protected iterate(
    iterator: AsyncIterator<T>,
  ): AsyncGenerator<T, void, undefined> {
    return iterateAbortable(this.signal, () => this.dispose(), iterator);
  }
}
