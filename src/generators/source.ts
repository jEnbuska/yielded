import type { IYieldedAsyncGenerator } from "./async/types.ts";
import type { IYieldedSyncGenerator } from "./sync/types.ts";

const done = { done: true, value: undefined } as const;

/**
 * The pipeline's signal. Its source holds it, so every step of the pipeline
 * shares it. It's given once: to `Yielded.from` for an async source, or to
 * `awaited()` or `parallel()`. The source and the resolvers read it when they
 * run, not when they're built, so a signal given after the first steps still
 * stops them.
 */
class PipelineSignal {
  #signal?: AbortSignal;

  get signal(): AbortSignal | undefined {
    return this.#signal;
  }

  /**
   * Gives the pipeline `signal`. `method` names the method it was given to,
   * for the error. Throws a `TypeError` if the pipeline already has a signal,
   * even the same one. `undefined` gives no signal.
   */
  set(signal: AbortSignal | undefined, method: string): void {
    if (signal === undefined) return;
    if (this.#signal) {
      throw new TypeError(
        `${method}: the pipeline already has a signal. Give a pipeline one signal only, to Yielded.from for an async source, or to one awaited() or parallel()`,
      );
    }
    this.#signal = signal;
  }
}

/**
 * A pipeline's source, which `Yielded.from` makes: the first step of the
 * pipeline, shared by every step after it, with the pipeline's signal.
 *
 * Once it's stopped, no read of it starts (src/STOPPING.md). `stop()` only
 * marks it so: the sync steps after it may be running when the pipeline is
 * stopped, and close it once their read ends (see `syncStep`).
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

  readonly #signal = new PipelineSignal();

  #closed = false;

  #stopped = false;

  constructor(iterable: Iterable<T>) {
    super();
    this.#iterator = iterable[Symbol.iterator]();
  }

  /** The pipeline's signal, if it has one yet. */
  get signal(): AbortSignal | undefined {
    return this.#signal.signal;
  }

  /** Gives the pipeline its signal: see `PipelineSignal.set`. */
  setSignal(signal: AbortSignal | undefined, method: string): void {
    this.#signal.set(signal, method);
  }

  /** No read starts once it's called: the next one closes the source. */
  stop(): void {
    this.#stopped = true;
  }

  next(): IteratorResult<T, void> {
    if (this.#closed || this.#stopped) return this.return();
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
 * The async flow's `SyncSource`: it holds the pipeline's signal, and closes
 * the source's iterator once. The step over it does the rest (`asyncStep`):
 * no read starts once it's stopped, and a read under way then gives `done`.
 * Every `return()` waits until the source's iterator is closed, including
 * one called while another is closing it.
 */
export class AsyncSource<T> implements IYieldedAsyncGenerator<T> {
  readonly #iterator: AsyncIterator<T>;

  readonly #signal = new PipelineSignal();

  /** Settles once the source's iterator is closed, or once it ended. */
  #closed?: Promise<unknown>;

  constructor(iterable: AsyncIterable<T>, signal: AbortSignal | undefined) {
    this.#iterator = iterable[Symbol.asyncIterator]();
    this.#signal.set(signal, "Yielded.from");
  }

  /** The pipeline's signal, if it has one yet. */
  get signal(): AbortSignal | undefined {
    return this.#signal.signal;
  }

  /** Gives the pipeline its signal: see `PipelineSignal.set`. */
  setSignal(signal: AbortSignal | undefined, method: string): void {
    this.#signal.set(signal, method);
  }

  [Symbol.asyncIterator]() {
    return this;
  }

  async next(): Promise<IteratorResult<T, void>> {
    if (this.#closed) return this.return();
    try {
      const result = await this.#iterator.next();
      if (result.done) this.#closed = Promise.resolve();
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

  /** Stops it at once, and closes the source's iterator: see `IYieldedSource.stop`. */
  stop(): Promise<unknown> {
    return this.return();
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
export type IPipelineSource = SyncSource<unknown> | AsyncSource<unknown>;

/**
 * Where a step reads the pipeline's signal: the pipeline's source, which
 * every step shares. The step reads it when it runs, not when it's built,
 * because `awaited()` or `parallel()` may give the signal after the step is
 * built.
 */
export type IYieldedSignalHolder = { readonly signal: AbortSignal | undefined };
