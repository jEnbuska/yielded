import type { IYieldedAsyncGenerator } from "./async/types.ts";
import type { IYieldedSyncGenerator } from "./sync/types.ts";

const done = { done: true, value: undefined } as const;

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

/**
 * A pipeline's source, which `Yielded.from` makes: the first step of the
 * pipeline, shared by every step after it, with the pipeline's signal.
 *
 * Once the signal has aborted, it stops: it closes the source's iterator and
 * ends, so no step reads from the source after the abort. It doesn't throw:
 * the resolver does (see AsyncResolversDisposableParent). The signal is
 * given only to `Yielded.from`, and never changes: the sync steps before
 * `awaited()` or `parallel()` stop at its abort this way. The async source
 * also drops an item whose read was in progress when the signal aborted.
 *
 * It isn't a generator, because a generator that hasn't started doesn't
 * close what it wraps when it's returned. `return()` closes the source's
 * iterator even when nothing was read, and only once: not again after the
 * source ended or threw.
 */
export class SyncSource<T>
  extends Iterator<T, void, void>
  implements IYieldedSyncGenerator<T>
{
  readonly #iterator: Iterator<T>;

  /** The pipeline's `PipeSignal`, from `Yielded.from`. */
  readonly #signal: PipeSignal;

  #closed = false;

  constructor(iterable: Iterable<T>, signal: PipeSignal) {
    super();
    this.#iterator = iterable[Symbol.iterator]();
    this.#signal = signal;
  }

  next(): IteratorResult<T, void> {
    if (this.#signal.aborted) return this.return();
    try {
      const result = this.#iterator.next();
      if (result.done) this.#closed = true;
      return result;
    } catch (error) {
      this.#closed = true;
      throw error;
    }
  }

  override return(): IteratorResult<T, void> {
    if (!this.#closed) {
      this.#closed = true;
      this.#iterator.return?.();
    }
    return done;
  }

  override throw(error: unknown): IteratorResult<T, void> {
    this.return();
    throw error;
  }
}

/**
 * The async flow's `SyncSource`. Every `return()` waits until the source's
 * iterator is closed, including one called while another is closing it.
 */
export class AsyncSource<T> implements IYieldedAsyncGenerator<T> {
  readonly #iterator: AsyncIterator<T>;

  /** The pipeline's `PipeSignal`, from `Yielded.from`. */
  readonly #signal: PipeSignal;

  /** Settles once the source's iterator is closed, or once it ended. */
  #closed?: Promise<unknown>;

  constructor(iterable: AsyncIterable<T>, signal: PipeSignal) {
    this.#iterator = iterable[Symbol.asyncIterator]();
    this.#signal = signal;
  }

  [Symbol.asyncIterator]() {
    return this;
  }

  async next(): Promise<IteratorResult<T, void>> {
    if (this.#closed || this.#signal.aborted) return this.return();
    try {
      const result = await this.#iterator.next();
      if (result.done) this.#closed = Promise.resolve();
      // The read was in progress when the signal aborted: drop what it gave.
      else if (this.#signal.aborted) return this.return();
      return result;
    } catch (error) {
      this.#closed = Promise.resolve();
      throw error;
    }
  }

  async return(): Promise<IteratorResult<T, void>> {
    this.#closed ??= Promise.resolve(this.#iterator.return?.());
    await this.#closed;
    return done;
  }

  async throw(error: unknown): Promise<IteratorResult<T, void>> {
    await this.return();
    throw error;
  }

  async [Symbol.asyncDispose]() {
    await this.return();
  }
}
