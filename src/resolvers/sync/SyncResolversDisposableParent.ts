import type { IYieldedSyncGenerator } from "../../generators/sync/types.ts";
import { ResolversDisposableParent } from "../ResolversDisposableParent.ts";

/**
 * The sync flow's resolvers. They don't check the signal: in a pipeline that
 * stays sync, only its source does (`SyncSource`), and the async and parallel
 * resolvers after `awaited()` and `parallel()` handle its abort.
 */
export class SyncResolversDisposableParent<T> extends ResolversDisposableParent<
  IYieldedSyncGenerator<T>
> {
  [Symbol.dispose](): void {
    this.dispose();
  }

  /** Runs `resolver` over `iterate()`, and closes the pipeline. */
  protected resolve<TArgs extends any[], TReturn>(
    resolver: (generator: IYieldedSyncGenerator<T>, ...args: TArgs) => TReturn,
    ...args: TArgs
  ): TReturn {
    try {
      return resolver(this.iterate(), ...args);
    } finally {
      this.dispose();
    }
  }

  /** Iterates the pipeline, and closes it once that ends. */
  protected *iterate(): Generator<T, void, undefined> {
    try {
      yield* this.generator;
    } finally {
      this.dispose();
    }
  }
}
