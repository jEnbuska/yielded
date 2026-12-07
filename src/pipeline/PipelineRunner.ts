import type { IPipelineSignal } from "./PipelineSignal.ts";
import { ignoreError } from "../utils/ignoreError.ts";

/** Calls `return()` on `iterator`, without leaving a rejection unhandled. */
export function close(iterator: IteratorObject<any> | AsyncIterator<any>) {
  const result = iterator.return?.();
  // The pipeline is being closed because it settled or was aborted: an error
  // from a source's `finally` here has no caller left to reach.
  if (result instanceof Promise) result.catch(ignoreError);
}

/**
 * Runs an async or parallel pipeline to its end, the base of their
 * resolvers: it holds the pipeline's last step and its `IPipelineSignal`,
 * which every step of the pipeline shares, and closes the pipeline once a
 * resolver settles. `AsyncPipelineRunner` and `ParallelPipelineRunner` run
 * it in their flows. The sync flow has none: it stops as the language does
 * (`STOPPING.md`).
 */
export class PipelineRunner<
  T extends IteratorObject<any> | AsyncIteratorObject<any>,
> {
  protected readonly generator: T;

  protected readonly signal: IPipelineSignal;

  constructor(generator: T, signal: IPipelineSignal) {
    this.generator = generator;
    this.signal = signal;
  }

  /**
   * Closes the pipeline without waiting: its last step, which closes every
   * step before it that has started, then aborts its signal, which closes
   * the source, for when one of them hasn't. A generator that hasn't started
   * doesn't close what it reads.
   */
  protected dispose(): void {
    close(this.generator);
    const closing = this.signal.abort();
    // An error from the source's `finally` here has no caller left to reach.
    if (closing instanceof Promise) closing.catch(ignoreError);
  }

  /**
   * Like `dispose()`, but it waits for the last step's `return()`, then for
   * the source's, so the source's async cleanup has finished when it
   * settles.
   */
  protected async disposeAsync(): Promise<void> {
    try {
      await this.generator.return?.(undefined);
    } finally {
      await this.signal.abort();
    }
  }
}
