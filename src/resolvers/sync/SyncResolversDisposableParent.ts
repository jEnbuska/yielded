import type { IYieldedSyncGenerator } from "../../generators/sync/types.ts";
import { ResolversDisposableParent } from "../ResolversDisposableParent.ts";

/**
 * The sync flow's resolvers. They throw the signal's reason if it has
 * aborted before they run or by the time they're done. Between the two,
 * only the source checks it (`SyncSource`): it reads nothing after the
 * abort.
 */
export class SyncResolversDisposableParent<T> extends ResolversDisposableParent<
  IYieldedSyncGenerator<T>
> {
  [Symbol.dispose](): void {
    this.dispose();
  }

  /**
   * Runs `resolver` over `iterate()`, and closes the pipeline. It throws the
   * signal's reason if it has aborted before `resolver` runs or by the time
   * it returns.
   */
  protected resolve<TArgs extends any[], TReturn>(
    resolver: (generator: IYieldedSyncGenerator<T>, ...args: TArgs) => TReturn,
    ...args: TArgs
  ): TReturn {
    try {
      this.signal?.throwIfAborted();
      const result = resolver(this.iterate(), ...args);
      this.signal?.throwIfAborted();
      return result;
    } finally {
      this.dispose();
    }
  }

  /**
   * Iterates the pipeline, and closes it once that ends. It throws the
   * signal's reason if it has aborted before the iteration starts or by the
   * time it ends.
   */
  protected *iterate(): Generator<T, void, undefined> {
    try {
      this.signal?.throwIfAborted();
      yield* this.generator;
      this.signal?.throwIfAborted();
    } finally {
      this.dispose();
    }
  }
}
