import type { IYieldedParallelGenerator } from "../../generators/parallel/types.ts";
import { abortable, iterateAbortable } from "../abortable.ts";
import { ResolversDisposableParent } from "../ResolversDisposableParent.ts";

/**
 * The parallel flow's resolvers, which run `ParallelGeneratorResolver` over
 * the pipeline. Like the async flow's, they reject with the signal's reason
 * if it has aborted before they run or by the time they settle, and as soon
 * as it aborts while they run (`abortable`).
 */
export class ParallelResolversDisposableParent<
  T,
> extends ResolversDisposableParent<IYieldedParallelGenerator<T>> {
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
      return await abortable(
        this.signal,
        () => this.dispose(),
        () => run(this.generator),
      );
    } finally {
      this.dispose();
    }
  }

  /** Iterates `source`, the pipeline in order, with `iterateAbortable`. */
  protected iterate(
    source: AsyncIterator<T>,
  ): AsyncGenerator<T, void, undefined> {
    return iterateAbortable(this.signal, () => this.dispose(), source);
  }
}
