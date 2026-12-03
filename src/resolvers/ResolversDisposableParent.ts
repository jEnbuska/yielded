import type { IDisposableParent } from "../generators/types.ts";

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
   * Closes this step, then every step before it, up to the source: a
   * generator that hasn't started doesn't close its upstream when it's
   * returned, so each one is returned on its own.
   */
  [Symbol.dispose](): void {
    close(this.generator);
    this.#parent?.[Symbol.dispose]();
  }

  /** Closes the pipeline and throws the signal's reason if it's aborted. */
  protected throwIfAborted(): void {
    if (!this.signal?.aborted) return;
    this[Symbol.dispose]();
    throw this.signal.reason;
  }
}
