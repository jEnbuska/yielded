import type { IYieldedSyncGenerator } from "../../generators/sync/types.ts";
import { ResolversDisposableParent } from "../ResolversDisposableParent.ts";

/**
 * The sync flow's resolvers. They add no abort listener: the abort fires from
 * inside one of the pipeline's own callbacks, while generators are running,
 * and `return()` on a running generator throws (#173). Instead, the source
 * stops reading once the signal aborts, and the resolver checks the signal
 * after every read from the pipeline, and throws its reason.
 */
export class SyncResolversDisposableParent<T> extends ResolversDisposableParent<
  IYieldedSyncGenerator<T>
> {
  [Symbol.dispose](): void {
    this.dispose();
  }

  /**
   * Runs `resolver` over `iterate()`, then checks the signal once more, for
   * an abort in the resolver's own callback, and closes the pipeline.
   */
  protected resolve<TArgs extends any[], TReturn>(
    resolver: (generator: IYieldedSyncGenerator<T>, ...args: TArgs) => TReturn,
    ...args: TArgs
  ): TReturn {
    this.throwIfAborted();
    try {
      const result = resolver(this.iterate(), ...args);
      this.throwIfAborted();
      return result;
    } finally {
      this.dispose();
    }
  }

  /** Iterates the pipeline with `pull()`, and closes it once that ends. */
  protected *iterate(): Generator<T, void, undefined> {
    try {
      while (true) {
        const result = this.pull();
        if (result.done) return;
        yield result.value;
      }
    } finally {
      this.dispose();
    }
  }

  /**
   * The pipeline's `next()`, but it throws the signal's reason, and closes
   * the pipeline, if the signal has aborted before or during the read.
   */
  protected pull(): IteratorResult<T, void> {
    this.throwIfAborted();
    const result = this.generator.next();
    this.throwIfAborted();
    return result;
  }
}
