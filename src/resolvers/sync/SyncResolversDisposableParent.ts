import type { IYieldedSyncGenerator } from "../../generators/sync/types.ts";
import { ResolversDisposableParent } from "../ResolversDisposableParent.ts";

/**
 * The sync flow's resolvers. They add no abort listener: the abort fires from
 * inside one of the pipeline's own callbacks, while generators are running,
 * and `return()` on a running generator throws (#173). Instead, the source
 * that `Yielded.from` makes throws the signal's reason before it reads the
 * next item, which closes every step on its way to the resolver.
 */
export class SyncResolversDisposableParent<T> extends ResolversDisposableParent<
  IYieldedSyncGenerator<T>
> {
  [Symbol.dispose](): void {
    this.dispose();
  }

  /**
   * Runs `resolver(generator, ...args)`, then checks the signal once more,
   * for an abort after the last item was read, and closes the pipeline.
   */
  protected resolve<TArgs extends any[], TReturn>(
    resolver: (generator: IYieldedSyncGenerator<T>, ...args: TArgs) => TReturn,
    ...args: TArgs
  ): TReturn {
    this.throwIfAborted();
    try {
      const result = resolver(this.generator, ...args);
      this.signal?.throwIfAborted();
      return result;
    } finally {
      this.dispose();
    }
  }

  /** Iterates the pipeline, and closes it once the iteration ends. */
  protected *iterate(): Generator<T, void, undefined> {
    this.throwIfAborted();
    try {
      for (const next of this.generator) {
        yield next;
      }
    } finally {
      this.dispose();
    }
  }
}
