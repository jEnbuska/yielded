/**
 * What every `Yielded` holds of its pipeline, instead of its source, and the
 * operators and resolvers that need it get, instead of the user's
 * `AbortSignal`. `aborted` is true once the user's signal has aborted or
 * `abort()` was called. `abort()` aborts only the pipeline, never the user's
 * signal, and closes the source: it returns what the source's `return()`
 * does. `throwIfAborted()` throws the user's signal's reason once it has
 * aborted. `listen()` gives a promise that rejects with that reason once the
 * user's signal aborts, to race a read against, until `stop()`. `promise`
 * rejects at either abort: at the user's only while a `listen()` hasn't
 * stopped.
 */
export interface PipeSignal {
  abort(): unknown;
  readonly aborted: boolean;
  throwIfAborted(): void;
  readonly promise: Promise<never>;
  listen(): { promise: Promise<never>; stop(): void };
}

/**
 * A pipeline's `PipeSignal`, for the user's `signal`. `Yielded.from` makes
 * one per pipeline, and only the operators and resolvers that stop what's
 * before them make another. `close` closes the source. `aborted` and
 * `throwIfAborted()` read `signal` directly, so they need no listener: it
 * listens to `signal` only while a `listen()` hasn't stopped, and never
 * after `abort()`, so a pipeline leaves no listener on it between reads.
 */
export class PipeController implements PipeSignal {
  readonly #resolvable = Promise.withResolvers<never>();

  readonly #signal: AbortSignal | undefined;

  readonly #close: () => unknown;

  #aborted = false;

  /** What rejects each `listen()` that hasn't stopped. */
  readonly #listeners = new Set<(reason: unknown) => void>();

  readonly #onAbort = () => {
    const reason = this.#signal?.reason;
    this.#resolvable.reject(reason);
    for (const reject of this.#listeners) reject(reason);
  };

  constructor(signal: AbortSignal | undefined, close: () => unknown) {
    this.#signal = signal;
    this.#close = close;
    // It's only ever raced: don't report it as unhandled when nothing waits.
    this.#resolvable.promise.catch(() => {});
  }

  abort(): unknown {
    this.#aborted = true;
    this.#resolvable.reject();
    this.#listeners.clear();
    this.#signal?.removeEventListener("abort", this.#onAbort);
    return this.#close();
  }

  get aborted(): boolean {
    return this.#aborted || this.#signal?.aborted === true;
  }

  get promise(): Promise<never> {
    return this.#resolvable.promise;
  }

  listen(): { promise: Promise<never>; stop(): void } {
    const { promise, reject } = Promise.withResolvers<never>();
    // It's only ever raced: don't report it as unhandled when nothing waits.
    promise.catch(() => {});
    const signal = this.#signal;
    if (!signal || this.#aborted) return { promise, stop() {} };
    if (!this.#listeners.size) {
      signal.addEventListener("abort", this.#onAbort, { once: true });
    }
    this.#listeners.add(reject);
    return {
      promise,
      stop: () => {
        if (this.#listeners.delete(reject) && !this.#listeners.size) {
          signal.removeEventListener("abort", this.#onAbort);
        }
      },
    };
  }

  throwIfAborted(): void {
    this.#signal?.throwIfAborted();
  }
}
