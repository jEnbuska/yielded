import type { IDisposableParent } from "../generators/types.ts";

/** Calls `return()` on `iterator`, without leaving a rejection unhandled. */
function close(iterator: IteratorObject<any> | AsyncIterator<any>) {
  const result = iterator.return?.();
  // The pipeline is being closed because it settled or was aborted: an error
  // from a source's `finally` here has no caller left to reach.
  if (result instanceof Promise) result.catch(() => {});
}

/**
 * The base of every resolver: it holds the pipeline's last generator, linked
 * to the steps before it, and the signal given to `Yielded.from`, and does
 * what every resolver does with them. A resolver closes the whole pipeline
 * once it settles, and throws the signal's reason if the signal aborts before
 * then.
 */
export class ResolversDisposableParent<
  T extends IteratorObject<any> | AsyncGenerator<any>,
> {
  protected readonly generator: Disposable & T;

  /** The signal given to `Yielded.from`, carried through every step. */
  protected readonly signal?: AbortSignal;

  constructor(parent: IDisposableParent, generator: T, signal?: AbortSignal) {
    this.signal = signal;
    // Disposing a step closes it, then every step before it, up to the
    // source: a generator that hasn't started doesn't close its upstream
    // when it's returned, so each one is returned on its own.
    this.generator = Object.assign(generator, {
      [Symbol.dispose]() {
        close(generator);
        parent?.[Symbol.dispose]();
      },
    });
  }

  /** Closes the pipeline and throws the signal's reason if it's aborted. */
  protected throwIfAborted(): void {
    if (!this.signal?.aborted) return;
    this.generator[Symbol.dispose]();
    throw this.signal.reason;
  }

  /**
   * Runs a sync resolver: `resolver(generator, ...args)`. The sync flow adds no abort listener: the abort
   * fires from inside one of the pipeline's own callbacks, while generators
   * are running, and `return()` on a running generator throws (#173).
   * Instead, the source that `Yielded.from` makes throws the signal's reason
   * before it reads the next item, and this checks the signal once more when
   * the resolver has finished, for an abort after the last item was read.
   */
  protected resolveSync<TArgs extends any[], TReturn>(
    resolver: (generator: T, ...args: TArgs) => TReturn,
    ...args: TArgs
  ): TReturn {
    this.throwIfAborted();
    try {
      const result = resolver(this.generator, ...args);
      this.signal?.throwIfAborted();
      return result;
    } finally {
      this.generator[Symbol.dispose]();
    }
  }

  /** Iterates `source`, the end of a sync pipeline, as `resolveSync` resolves one. */
  protected *iterateSync<TItem>(
    source: Iterable<TItem>,
  ): Generator<TItem, void, undefined> {
    this.throwIfAborted();
    try {
      for (const next of source) {
        yield next;
      }
    } finally {
      this.generator[Symbol.dispose]();
    }
  }

  /**
   * Runs an async or parallel resolver: `resolver(generator, ...args)`. It
   * rejects with the signal's reason
   * as soon as the signal aborts, without waiting for the item in progress,
   * and closes the pipeline from a later microtask, when no sync generator
   * of it can be running.
   */
  protected async resolveAsync<TArgs extends any[], TReturn>(
    resolver: (generator: T, ...args: TArgs) => Promise<TReturn>,
    ...args: TArgs
  ): Promise<TReturn> {
    this.throwIfAborted();
    const aborted = this.#whenAborted();
    try {
      const running = resolver(this.generator, ...args);
      if (!aborted) return await running;
      // Once the abort wins, the run's own outcome has nowhere to go.
      running.catch(() => {});
      return await Promise.race([running, aborted.promise]);
    } finally {
      aborted?.stop();
      this.generator[Symbol.dispose]();
    }
  }

  /** Iterates `source`, the end of an async pipeline, as `resolveAsync` resolves one. */
  protected async *iterateAsync<TItem>(
    source: AsyncIterator<TItem>,
  ): AsyncGenerator<TItem, void, undefined> {
    this.throwIfAborted();
    const aborted = this.#whenAborted();
    try {
      while (true) {
        this.signal?.throwIfAborted();
        const pending = source.next();
        let result: IteratorResult<TItem>;
        if (aborted) {
          pending.catch(() => {});
          result = await Promise.race([pending, aborted.promise]);
        } else {
          result = await pending;
        }
        if (result.done) return;
        yield result.value;
      }
    } finally {
      aborted?.stop();
      close(source);
      this.generator[Symbol.dispose]();
    }
  }

  /** A promise that rejects with the signal's reason once it aborts. */
  #whenAborted() {
    const { signal } = this;
    if (!signal) return undefined;
    const { promise, reject } = Promise.withResolvers<never>();
    // It's only ever raced: don't report it as unhandled when nothing waits.
    promise.catch(() => {});
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    return {
      promise,
      stop: () => signal.removeEventListener("abort", onAbort),
    };
  }
}
