import type { IYieldedSource } from "../generators/source.ts";

/** Calls `return()` on `iterator`, without leaving a rejection unhandled. */
export function close(iterator: IteratorObject<any> | AsyncIterator<any>) {
  const result = iterator.return?.();
  // The pipeline is being closed because it settled or was aborted: an error
  // from a source's `finally` here has no caller left to reach.
  if (result instanceof Promise) result.catch(() => {});
}

/**
 * The base of every resolver: it holds the pipeline's last step and its
 * source, which every step of the pipeline shares, with the signal given to
 * `Yielded.from`. A resolver closes the pipeline once it settles, and throws
 * the signal's reason if the signal aborts before then:
 * `SyncResolversDisposableParent` and `AsyncResolversDisposableParent` do
 * that for their flows.
 */
export class ResolversDisposableParent<
  T extends IteratorObject<any> | AsyncGenerator<any>,
> {
  protected readonly generator: T;

  protected readonly source?: IYieldedSource;

  constructor(generator: T, source?: IYieldedSource) {
    this.generator = generator;
    this.source = source;
  }

  /** The signal given to `Yielded.from`. */
  protected get signal(): AbortSignal | undefined {
    return this.source?.signal;
  }

  /**
   * Closes the pipeline without waiting: its last step, which closes every
   * step before it that has started, and its source, for when one of them
   * hasn't. A generator that hasn't started doesn't close what it reads.
   */
  protected dispose(): void {
    close(this.generator);
    if (this.source) close(this.source);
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
      await this.source?.return();
    }
  }

  /** Closes the pipeline and throws the signal's reason if it's aborted. */
  protected throwIfAborted(): void {
    if (!this.signal?.aborted) return;
    this.dispose();
    throw this.signal.reason;
  }
}
