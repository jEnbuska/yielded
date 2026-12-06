import type { IYieldedAsyncGenerator } from "./async/types.ts";
import type { IYieldedSyncGenerator } from "./sync/types.ts";

const done = { done: true, value: undefined } as const;

/**
 * What the operators and resolvers that need it get of a pipeline's signal,
 * instead of the user's `AbortSignal` (src/STOPPING.md). `aborted` is true
 * once the user's signal has aborted or `abort()` was called. `abort()`
 * aborts only the pipeline, never the user's signal. `throwIfAborted()`
 * throws the user's signal's reason once it has aborted. `promise` rejects
 * at either abort, to race a read or a callback against.
 */
interface PipeSignal {
  abort(): void;
  readonly aborted: boolean;
  throwIfAborted(): void;
  readonly promise: Promise<never>;
}

/**
 * A pipeline's `PipeSignal`, for the user's `signal`. `Yielded.from` makes
 * one per pipeline, and only the operators and resolvers that stop what's
 * before them make another. `aborted` and `throwIfAborted()` read `signal`
 * directly, so they need no listener: it listens to `signal` only once
 * `promise` is read, until `abort()`.
 */
export class PipeController implements PipeSignal {
  readonly #resolvable = Promise.withResolvers<never>();

  readonly #signal: AbortSignal | undefined;

  #aborted = false;

  #listening = false;

  readonly #onAbort = () => this.#resolvable.reject(this.#signal?.reason);

  constructor(signal: AbortSignal | undefined) {
    this.#signal = signal;
    // It's only ever raced: don't report it as unhandled when nothing waits.
    this.#resolvable.promise.catch(() => {});
  }

  abort(): void {
    this.#aborted = true;
    this.#resolvable.reject();
    if (this.#listening) {
      this.#signal?.removeEventListener("abort", this.#onAbort);
    }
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

  /** The pipeline's signal, from `Yielded.from`. */
  readonly signal: AbortSignal | undefined;

  /** The pipeline's `PipeSignal`, from `Yielded.from`. */
  readonly controller: PipeSignal;

  #closed = false;

  constructor(
    iterable: Iterable<T>,
    signal: AbortSignal | undefined,
    controller: PipeSignal,
  ) {
    super();
    this.#iterator = iterable[Symbol.iterator]();
    this.signal = signal;
    this.controller = controller;
  }

  next(): IteratorResult<T, void> {
    if (this.controller.aborted) return this.return();
    try {
      const result = this.#iterator.next();
      if (result.done) this.#closed = true;
      return result;
    } catch (error) {
      this.#closed = true;
      this.controller.abort();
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
    this.controller.abort();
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

  /** The pipeline's signal, from `Yielded.from`. */
  readonly signal: AbortSignal | undefined;

  /** Settles once the source's iterator is closed, or once it ended. */
  #closed?: Promise<unknown>;

  constructor(iterable: AsyncIterable<T>, signal: AbortSignal | undefined) {
    this.#iterator = iterable[Symbol.asyncIterator]();
    this.signal = signal;
  }

  [Symbol.asyncIterator]() {
    return this;
  }

  async next(): Promise<IteratorResult<T, void>> {
    if (this.#closed || this.signal?.aborted) return this.return();
    try {
      const result = await this.#iterator.next();
      if (result.done) this.#closed = Promise.resolve();
      // The read was in progress when the signal aborted: drop what it gave.
      else if (this.signal?.aborted) return this.return();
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

/** A pipeline's source, sync or async. */
export type IYieldedSource = SyncSource<unknown> | AsyncSource<unknown>;

/**
 * Where an operator reads the pipeline's signal: the pipeline's source, which
 * every step shares.
 */
export type IYieldedSignalHolder = { readonly signal: AbortSignal | undefined };
