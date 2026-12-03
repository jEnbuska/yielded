/** Calls `return()` on `iterator`, without leaving a rejection unhandled. */
export function close(iterator: IteratorObject<any> | AsyncIterator<any>) {
  const result = iterator.return?.();
  // The pipeline is being closed because it settled or was aborted: an error
  // from a source's `finally` here has no caller left to reach.
  if (result instanceof Promise) result.catch(() => {});
}

/**
 * The base of every resolver: it holds the pipeline's last generator, linked
 * to the steps before it, and the signal given to `Yielded.from`. A resolver
 * closes the whole pipeline once it settles, and throws the signal's reason
 * if the signal aborts before then: `SyncResolversDisposableParent` and
 * `AsyncResolversDisposableParent` do that for their flows.
 */
/** The step before this one: disposing a step disposes its parent too. */
export type IDisposableParent = ResolversDisposableParent<any> | undefined;

export class ResolversDisposableParent<
  T extends IteratorObject<any> | AsyncGenerator<any>,
> {
  protected readonly generator: T;

  /** The signal given to `Yielded.from`, carried through every step. */
  protected readonly signal?: AbortSignal;

  readonly #parent: IDisposableParent;

  constructor(parent: IDisposableParent, generator: T, signal?: AbortSignal) {
    this.#parent = parent;
    this.generator = generator;
    this.signal = signal;
  }

  /**
   * Closes this step, then every step before it, up to the source, without
   * waiting for any of them: a generator that hasn't started doesn't close
   * its upstream when it's returned, so each one is returned on its own.
   */
  protected dispose(): void {
    close(this.generator);
    this.#parent?.dispose();
  }

  /**
   * Like `dispose()`, but waits for each step's `return()` before it moves
   * to the step before it, so a source's async cleanup has finished when
   * it settles.
   */
  protected async disposeAsync(): Promise<void> {
    try {
      await this.generator.return?.(undefined);
    } finally {
      await this.#parent?.disposeAsync();
    }
  }

  /** Closes the pipeline and throws the signal's reason if it's aborted. */
  protected throwIfAborted(): void {
    if (!this.signal?.aborted) return;
    this.dispose();
    throw this.signal.reason;
  }
}
