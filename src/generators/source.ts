import type { IYieldedSyncGenerator } from "./sync/types.ts";

const done = { done: true, value: undefined } as const;

/**
 * The pipeline's signal, which every step of the pipeline shares. It's given
 * once: to `Yielded.from` for an async source, or to `awaited()` or
 * `parallel()`. A run reads it when it starts, not when the steps are
 * built, so a signal given after the first steps still stops them
 * (src/STOPPING.md). An async pipeline holds it here; a sync one in its
 * `SyncSource`.
 */
export class PipelineSignal {
  #signal?: AbortSignal;

  get signal(): AbortSignal | undefined {
    return this.#signal;
  }

  /**
   * Gives the pipeline `signal`. `method` names the method it was given to,
   * for the error. Throws a `TypeError` if the pipeline already has a signal,
   * even the same one. `undefined` gives no signal.
   */
  setSignal(signal: AbortSignal | undefined, method: string): void {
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
 * A sync pipeline's source, which `Yielded.from` makes: the sync flow's one
 * place for `next`, `return`, `throw` and `stop` (src/STOPPING.md). It also
 * holds the pipeline's signal.
 *
 * Once it's stopped, it returns `done` without calling its iterator's
 * `next()`, and it closes its iterator at once, unless the iterator is
 * running: a sync callback in the steps after it, or the source itself, can
 * abort the signal while it reads. Then the read under way closes it when it
 * ends.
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

  #reading = false;

  constructor(iterable: Iterable<T>) {
    super();
    this.#iterator = iterable[Symbol.iterator]();
  }

  /** The pipeline's signal, if it has one yet. */
  get signal(): AbortSignal | undefined {
    return this.#signal.signal;
  }

  /** Gives the pipeline its signal: see `PipelineSignal.setSignal`. */
  setSignal(signal: AbortSignal | undefined, method: string): void {
    this.#signal.setSignal(signal, method);
  }

  /** Whether it has been stopped. */
  get stopped(): boolean {
    return this.#stopped;
  }

  /** Stops it: no read of it starts after it, and its iterator is closed. */
  stop(): void {
    this.#stopped = true;
    if (!this.#reading) this.return();
  }

  next(): IteratorResult<T, void> {
    if (this.#closed || this.#stopped) return this.return();
    this.#reading = true;
    try {
      const result = this.#iterator.next();
      if (result.done) this.#closed = true;
      return result;
    } catch (error) {
      this.#closed = true;
      throw error;
    } finally {
      this.#reading = false;
      // Stopped while it read: close it now that it's no longer running.
      if (this.#stopped) this.return();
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

/** What holds a pipeline's signal: a sync pipeline's source, or an async one's `PipelineSignal`. */
export type IPipelineSource = SyncSource<unknown> | PipelineSignal;

/**
 * Where a step reads the pipeline's signal. The step reads it when it runs,
 * not when it's built, because `awaited()` or `parallel()` may give the
 * signal after the step is built.
 */
export type IYieldedSignalHolder = { readonly signal: AbortSignal | undefined };
