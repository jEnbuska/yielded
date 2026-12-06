/**
 * What every `Yielded` holds of its pipeline, instead of its source, and the
 * operators and resolvers that need it get, instead of the user's
 * `AbortSignal`. `aborted` is true once the user's signal has aborted or
 * `abort()` was called. `abort()` aborts only the pipeline, never the user's
 * signal, and closes the source: it returns what the source's `return()`
 * does. `throwIfAborted()` throws the user's signal's reason once it has
 * aborted. `promise` rejects at either abort, with that reason at the user's,
 * to race a read or a callback against. `proxy()` gives the steps after a
 * step that stops what's before it, such as `take`, a `PipeSignal` of their
 * own: it aborts with the user's signal, and its `abort()` aborts this one
 * too, but this one's `abort()` leaves it alone.
 */
export interface PipeSignal {
  abort(): unknown;
  readonly aborted: boolean;
  throwIfAborted(): void;
  readonly promise: Promise<never>;
  proxy(): PipeSignal;
}

/**
 * A pipeline's `PipeSignal`, for the user's `signal`. `Yielded.from` makes
 * one per pipeline, and only the operators and resolvers that stop what's
 * before them make another. `close` closes the source. `aborted` and
 * `throwIfAborted()` read `signal` directly, so they need no listener: it
 * listens to `signal` only once `promise` is read, until `abort()`.
 */
export class PipeController implements PipeSignal {
  readonly #resolvable = Promise.withResolvers<never>();

  readonly #signal: AbortSignal | undefined;

  readonly #close: () => unknown;

  #aborted = false;

  #listening = false;

  readonly #onAbort = () => this.#resolvable.reject(this.#signal?.reason);

  constructor(signal: AbortSignal | undefined, close: () => unknown) {
    this.#signal = signal;
    this.#close = close;
    // It's only ever raced: don't report it as unhandled when nothing waits.
    this.#resolvable.promise.catch(() => {});
  }

  abort(): unknown {
    this.#aborted = true;
    this.#resolvable.reject();
    if (this.#listening) {
      this.#signal?.removeEventListener("abort", this.#onAbort);
    }
    return this.#close();
  }

  get aborted(): boolean {
    return this.#aborted || this.#signal?.aborted === true;
  }

  get promise(): Promise<never> {
    if (!this.#listening && !this.#aborted && this.#signal) {
      this.#listening = true;
      if (this.#signal.aborted) this.#onAbort();
      else
        this.#signal.addEventListener("abort", this.#onAbort, { once: true });
    }
    return this.#resolvable.promise;
  }

  throwIfAborted(): void {
    this.#signal?.throwIfAborted();
  }

  proxy(): PipeSignal {
    return new PipeController(this.#signal, () => this.abort());
  }
}

/** What `whenAborted` calls once each `PipeSignal` aborts. */
const callbacks = new WeakMap<PipeSignal, Set<() => void>>();

/**
 * Calls `callback` once `signal` aborts, at either abort, until the function
 * it returns is called. `signal.promise` gets one reaction for all of them,
 * and not one each: a promise keeps every reaction until it settles, which
 * a read of each item would grow without end.
 */
export function whenAborted(
  signal: PipeSignal,
  callback: () => void,
): () => void {
  let waiting = callbacks.get(signal);
  if (!waiting) {
    const created = new Set<() => void>();
    waiting = created;
    callbacks.set(signal, created);
    signal.promise.catch(() => {
      for (const call of created) call();
      created.clear();
    });
  }
  waiting.add(callback);
  return () => waiting.delete(callback);
}
