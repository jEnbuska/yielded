import type { IYieldedAsyncGenerator } from "../../generators/async/types.ts";
import type { IPipelineSource } from "../../generators/source.ts";
import {
  asyncStep,
  type IStoppable,
  type IYieldedSource,
} from "../../generators/step.ts";
import { ResolversDisposableParent } from "../ResolversDisposableParent.ts";

const ignore = () => {};

/**
 * The async and parallel flows' resolvers. A resolver, or a `for await` over
 * the pipeline, is a run of it (src/STOPPING.md): it stops the pipeline once
 * it settles. The pipeline's signal, given to `Yielded.from` for an async
 * source, or to `awaited()` or `parallel()`, is one more way to end a run:
 * at the abort, the run stops the pipeline with the signal's reason, so its
 * reads reject with it, and rejects with it at once.
 */
export class AsyncResolversDisposableParent<
  T,
> extends ResolversDisposableParent<IYieldedAsyncGenerator<T>> {
  /**
   * This step, as the step after it, or this resolver, reads it: stopping
   * it stops every step of the pipeline, at once.
   */
  protected readonly step: IYieldedSource<true, T>;

  constructor(
    generator: IYieldedAsyncGenerator<T>,
    source?: IPipelineSource,
    before?: IStoppable,
  ) {
    super(generator, source);
    // A ParallelGenerator is a source itself: it stops the step before it at
    // once, and reads nothing once it's stopped.
    this.step =
      "stopped" in generator && !before
        ? (generator as IYieldedSource<true, T>)
        : asyncStep(generator, before);
  }

  [Symbol.asyncDispose](): Promise<void> {
    return this.disposeAsync();
  }

  /**
   * The pipeline's signal. It's read when the resolver runs, so it's there
   * even when it was given after this step was built.
   */
  protected get signal(): AbortSignal | undefined {
    return this.source?.signal;
  }

  /** Stops the pipeline without waiting. */
  protected dispose(): void {
    this.step.stop().catch(ignore);
  }

  /** Stops the pipeline, and waits until it's closed. */
  protected async disposeAsync(): Promise<void> {
    await this.step.stop();
  }

  /**
   * Runs `resolver` over the pipeline, and stops it once it settles. At the
   * abort it rejects with the signal's reason at once, even while `resolver`
   * waits for a callback.
   */
  protected async resolve<TArgs extends any[], TReturn>(
    resolver: (
      generator: IYieldedSource<true, T>,
      ...args: TArgs
    ) => Promise<TReturn>,
    ...args: TArgs
  ): Promise<TReturn> {
    try {
      const watch = this.#watch(this.step);
      const running = resolver(this.step, ...args);
      if (!watch) return await running;
      try {
        return await watch.race(running);
      } finally {
        watch.stop();
      }
    } finally {
      this.dispose();
    }
  }

  /**
   * Iterates `step`, the end of the pipeline, as one run, and stops it once
   * the iteration ends.
   */
  protected async *iterate<TItem>(
    step: IYieldedSource<true, TItem>,
  ): AsyncGenerator<TItem, void, undefined> {
    const watch = this.#watch(step);
    try {
      while (true) {
        const result = await step.next();
        if (result.done) return;
        yield result.value;
      }
    } finally {
      watch?.stop();
      step.stop().catch(ignore);
    }
  }

  /** `next()` on the pipeline, called by hand: a run of its own. */
  protected async pull(): Promise<IteratorResult<T, void>> {
    const watch = this.#watch(this.step);
    try {
      return await this.step.next();
    } finally {
      watch?.stop();
    }
  }

  /**
   * Watches the signal for one run of `step`: one `abort` listener, which
   * stops `step` with the signal's reason. `race(promise)` rejects with the
   * reason once it has aborted, and `stop()` removes the listener.
   * `undefined` without a signal. If the signal has already aborted, it
   * stops `step` and throws the reason.
   */
  #watch(step: IYieldedSource<true, unknown>) {
    const { signal } = this;
    if (!signal) return undefined;
    const abort = () => {
      step.stop({ reason: signal.reason }).catch(ignore);
    };
    if (signal.aborted) {
      abort();
      throw signal.reason;
    }
    const { promise: aborted, reject } = Promise.withResolvers<never>();
    aborted.catch(ignore);
    const onAbort = () => {
      reject(signal.reason);
      abort();
    };
    signal.addEventListener("abort", onAbort);
    return {
      race<TValue>(promise: Promise<TValue>): Promise<TValue> {
        // Once the abort wins, what `promise` settles with goes nowhere. The
        // abort comes first, so it wins when both have settled.
        promise.catch(ignore);
        return Promise.race([aborted, promise]);
      },
      stop: () => signal.removeEventListener("abort", onAbort),
    };
  }
}
