import type { IYieldedAsyncGenerator } from "../../generators/async/types.ts";
import { type IPipelineSource, SyncSource } from "../../generators/source.ts";
import {
  asyncStep,
  closeAll,
  type IStep,
  type IYieldedSource,
} from "../../generators/step.ts";

const ignore = () => {};

/**
 * The async and parallel flows' resolvers. The pipeline's signal is given to
 * `Yielded.from` for an async source, or to `awaited()` or `parallel()`.
 * They reject with the signal's reason as soon as the signal aborts, without
 * waiting for the items in progress, and stop the pipeline then, and once
 * they settle (src/STOPPING.md).
 */
export class AsyncResolversDisposableParent<T> {
  protected readonly generator: IYieldedAsyncGenerator<T>;

  protected readonly source?: IPipelineSource;

  /** This step, as the step after it, or this resolver, reads it. */
  protected readonly step: IYieldedSource<true, T>;

  constructor(
    generator: IYieldedAsyncGenerator<T>,
    source?: IPipelineSource,
    before?: IStep,
  ) {
    this.generator = generator;
    this.source = source;
    // A ParallelGenerator stops the step before it itself.
    this.step =
      "stopped" in generator && !before
        ? (generator as IYieldedSource<true, T>)
        : asyncStep(generator, before);
  }

  [Symbol.asyncDispose](): Promise<void> {
    return this.dispose();
  }

  /**
   * Ends the pipeline at `step`, its last step: stops it, which stops every
   * step before it, and a sync source, which the parallel flow reads through
   * the sync steps, then closes every step (`closeAll`).
   */
  protected dispose(
    step: IYieldedSource<true, unknown> = this.step,
  ): Promise<void> {
    step.stop();
    if (this.source instanceof SyncSource) this.source.stop();
    const closed = closeAll(step);
    closed.catch(ignore);
    return closed;
  }

  /**
   * Runs `resolver` over the pipeline, read with `pull()`, and ends the
   * pipeline once it settles. It rejects with the signal's reason as soon as
   * the signal aborts, also while the resolver waits for one of its own
   * callbacks. Reads may overlap: the parallel flow's resolvers make several
   * at a time.
   */
  protected async resolve<TArgs extends any[], TReturn>(
    resolver: (
      generator: IYieldedSource<true, T>,
      ...args: TArgs
    ) => Promise<TReturn>,
    ...args: TArgs
  ): Promise<TReturn> {
    try {
      return await this.#abortable(() =>
        resolver(this.#pulled(this.step), ...args),
      );
    } finally {
      this.dispose();
    }
  }

  /**
   * Iterates `source`, the end of the pipeline, with `pull()`, and ends the
   * pipeline at it once the iteration ends.
   */
  protected async *iterate<TItem>(
    source: IYieldedSource<true, TItem>,
  ): AsyncGenerator<TItem, void, undefined> {
    try {
      yield* this.#pulled(source);
    } finally {
      this.dispose(source);
    }
  }

  /**
   * `source.next()`, but it rejects with the signal's reason, and ends the
   * pipeline, as soon as the signal aborts.
   */
  protected pull<TItem>(
    source: AsyncIterator<TItem>,
  ): Promise<IteratorResult<TItem>> {
    return this.#abortable(() => source.next());
  }

  /** `source`, with every `next()` made with `pull()`. */
  #pulled<TItem>(
    source: IYieldedSource<true, TItem>,
  ): IYieldedSource<true, TItem> {
    return {
      get stopped() {
        return source.stopped;
      },
      stop: () => source.stop(),
      next: () => this.pull(source),
      return: (value) => source.return(value),
      throw: (error) => source.throw(error),
      [Symbol.asyncIterator]() {
        return this;
      },
      async [Symbol.asyncDispose]() {
        await source.return(undefined);
      },
    };
  }

  /** Ends the pipeline and throws the signal's reason if it has aborted. */
  #throwIfAborted(): void {
    const signal = this.source?.signal;
    if (!signal?.aborted) return;
    this.dispose();
    throw signal.reason;
  }

  /**
   * Runs `run`, but rejects with the signal's reason if the signal aborts
   * before it starts, while it runs or by the time it settles. The abort ends
   * the pipeline at once, so no step starts work after it.
   */
  async #abortable<TReturn>(run: () => Promise<TReturn>): Promise<TReturn> {
    this.#throwIfAborted();
    const signal = this.source?.signal;
    if (!signal) return run();
    const { promise: aborted, reject } = Promise.withResolvers<never>();
    // It's only ever raced: don't report it as unhandled when nothing waits.
    aborted.catch(ignore);
    const onAbort = () => {
      reject(signal.reason);
      this.dispose();
    };
    const running = runsWith(signal);
    running.add(onAbort);
    try {
      const result = run();
      // Once the abort wins, the run's own outcome has nowhere to go.
      result.catch(ignore);
      const value = await Promise.race([aborted, result]);
      this.#throwIfAborted();
      return value;
    } finally {
      running.delete(onAbort);
    }
  }
}

/** The runs in progress with each signal, which its abort stops. */
const runs = new WeakMap<AbortSignal, Set<() => void>>();

/**
 * The runs in progress with `signal`. The signal gets one abort listener,
 * the first time a run uses it, however many runs use it after: a run adds
 * itself to the set and removes itself, and never touches the signal. It
 * can't be one shared promise that the runs race: a promise keeps every
 * reaction until it settles, so each race, and the item it gave, would be
 * kept until the signal aborts.
 */
function runsWith(signal: AbortSignal): Set<() => void> {
  const existing = runs.get(signal);
  if (existing) return existing;
  const created = new Set<() => void>();
  signal.addEventListener(
    "abort",
    () => {
      for (const onAbort of created) onAbort();
    },
    { once: true },
  );
  runs.set(signal, created);
  return created;
}
