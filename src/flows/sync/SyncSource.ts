import type { PipelineSignal } from "../../pipeline/PipelineSignal.ts";
import type { IYieldedSyncGenerator } from "./generatorTypes.ts";

const done = { done: true, value: undefined } as const;

/**
 * A pipeline's source, which only `Yielded.from` makes and knows: the steps
 * after it see a generator, and the pipeline's `PipelineSignal`, whose `abort()`
 * closes it.
 *
 * Once the `PipelineSignal` has aborted, it stops: it closes the source's
 * iterator and ends, so nothing is read from the source after the abort. It
 * doesn't throw: the resolver does. The async source also drops an item
 * whose read was in progress when the signal aborted.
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

  /** The pipeline's `PipelineSignal`, from `Yielded.from`. */
  readonly #signal: PipelineSignal;

  #closed = false;

  constructor(iterable: Iterable<T>, signal: PipelineSignal) {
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
