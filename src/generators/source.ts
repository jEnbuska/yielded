import type { IYieldedSyncGenerator } from "./sync/types.ts";

const done = { done: true, value: undefined } as const;

/**
 * Where a pipeline holds its signal, which every step of it shares: a sync
 * pipeline's `SyncSource`, or a plain object for an async one. The signal
 * is given once: to `Yielded.from` for an async source, or to `awaited()`
 * or `parallel()`. A run reads it when it starts, not when the steps are
 * built, so a signal given after the first steps still stops them
 * (src/STOPPING.md).
 */
export type IPipelineSource = { signal?: AbortSignal | undefined };

/**
 * Gives `pipeline` its signal. `method` names the method it was given to,
 * for the error. Throws a `TypeError` if the pipeline already has a signal,
 * even the same one. `undefined` gives no signal.
 */
export function setSignal(
  pipeline: IPipelineSource | undefined,
  signal: AbortSignal | undefined,
  method: string,
): void {
  if (!pipeline || signal === undefined) return;
  if (pipeline.signal) {
    throw new TypeError(
      `${method}: the pipeline already has a signal. Give a pipeline one signal only, to Yielded.from for an async source, or to one awaited() or parallel()`,
    );
  }
  pipeline.signal = signal;
}

/**
 * A sync pipeline's source, which `Yielded.from` makes: the sync flow's one
 * place for `next`, `return`, `throw` and `stop` (src/STOPPING.md). It also
 * holds the pipeline's signal. Once it's stopped, it returns `done` without
 * calling its iterator's `next()`. `return()` closes it.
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
  /** The pipeline's signal, once `setSignal` gives it one. */
  signal?: AbortSignal;

  readonly #iterator: Iterator<T>;

  #closed = false;

  #stopped = false;

  constructor(iterable: Iterable<T>) {
    super();
    this.#iterator = iterable[Symbol.iterator]();
  }

  /** Whether it has been stopped. */
  get stopped(): boolean {
    return this.#stopped;
  }

  /** No more data from it: `next()` returns `done` from now on. */
  stop(): void {
    this.#stopped = true;
  }

  next(): IteratorResult<T, void> {
    if (this.#stopped) return done;
    if (this.#closed) return this.return();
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
