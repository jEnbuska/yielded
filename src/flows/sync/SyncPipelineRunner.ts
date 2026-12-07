import type { IYieldedSyncGenerator } from "./types.ts";
import { PipelineRunner } from "../../pipeline/PipelineRunner.ts";

/**
 * Runs a sync pipeline for its resolvers, which throw the signal's reason if it has
 * aborted before they run or by the time they're done. Between the two,
 * only the source checks it: it reads nothing after the abort. Reading the
 * pipeline by hand, with `next()`, `return()` or `for...of`, goes through
 * one iterator, `reader`, which checks the signal the same way.
 */
export class SyncPipelineRunner<T> extends PipelineRunner<
  IYieldedSyncGenerator<T>
> {
  /**
   * What the pipeline reads through: its `next()` and `return()` use it, and
   * the pipeline is its own iterator (#406), so `for...of` does too, and they
   * stop alike (#383).
   */
  protected readonly reader: Generator<T, void, undefined> = this.iterate();

  [Symbol.dispose](): void {
    this.dispose();
  }

  /**
   * Runs `resolver` over the pipeline, and closes it. It throws the signal's
   * reason if it has aborted before `resolver` runs or by the time it
   * returns.
   */
  protected resolve<TArgs extends any[], TReturn>(
    resolver: (generator: IYieldedSyncGenerator<T>, ...args: TArgs) => TReturn,
    ...args: TArgs
  ): TReturn {
    try {
      this.signal.throwIfAborted();
      const result = resolver(this.generator, ...args);
      this.signal.throwIfAborted();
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
  private *iterate(): Generator<T, void, undefined> {
    try {
      this.signal.throwIfAborted();
      yield* this.generator;
      this.signal.throwIfAborted();
    } finally {
      this.dispose();
    }
  }
}
