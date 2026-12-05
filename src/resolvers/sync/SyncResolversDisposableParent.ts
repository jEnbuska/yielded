import type { IYieldedSyncGenerator } from "../../generators/sync/types.ts";
import type { IPipelineSource, SyncSource } from "../../generators/source.ts";
import { close } from "../../generators/step.ts";

/**
 * The sync flow's resolvers. A pipeline that stays sync has no signal: only
 * `awaited()` and `parallel()` give a sync source one, and the async and
 * parallel resolvers after them handle its abort.
 */
export class SyncResolversDisposableParent<T> {
  protected readonly generator: IYieldedSyncGenerator<T>;

  protected readonly source?: IPipelineSource;

  constructor(generator: IYieldedSyncGenerator<T>, source?: IPipelineSource) {
    this.generator = generator;
    this.source = source;
  }

  [Symbol.dispose](): void {
    this.dispose();
  }

  /**
   * Closes the pipeline: its last step, which closes every step before it
   * that has started, and its source, for when one of them hasn't. A
   * generator that hasn't started doesn't close what it reads.
   */
  protected dispose(): void {
    close(this.generator);
    close(this.source as SyncSource<unknown>);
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
