import type { PipelineSignal } from "../general/PipelineSignal.ts";
import { ignoreError } from "../general/utils/ignoreError.ts";

/** Calls `return()` on `iterator`, without leaving a rejection unhandled. */
export function close(iterator: IteratorObject<any> | AsyncIterator<any>) {
  const result = iterator.return?.();
  // The pipeline is being closed because it settled or was aborted: an error
  // from a source's `finally` here has no caller left to reach.
  if (result instanceof Promise) result.catch(ignoreError);
}

/**
 * The base of every resolver: it holds the pipeline's last step and its
 * `PipelineSignal`, which every step of the pipeline shares. A resolver closes
 * the pipeline once it settles: `SyncResolversDisposableParent` and
 * `AsyncResolversDisposableParent` do that for their flows.
 */
export class ResolversDisposableParent<
  T extends IteratorObject<any> | AsyncGenerator<any>,
> {
  protected readonly generator: T;

  protected readonly signal: PipelineSignal;

  constructor(generator: T, signal: PipelineSignal) {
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
