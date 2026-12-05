import type { IYieldedAsyncGenerator } from "../../generators/async/types.ts";
import type { IPipelineSource } from "../../generators/source.ts";
import {
  asyncStep,
  type IYieldedSource,
  type IStoppable,
} from "../../generators/step.ts";
import { ResolversDisposableParent } from "../ResolversDisposableParent.ts";

const ignore = () => {};

/**
 * The async and parallel flows' resolvers. A resolver, or a `for await` over
 * the pipeline, is a run of it (src/STOPPING.md): it stops the pipeline
 * once it settles. The pipeline's signal, given to `Yielded.from` for an
 * async source, or to `awaited()` or `parallel()`, is one more way to end a
 * run: at the abort, the run rejects with the signal's reason at once,
 * without waiting for the items in progress, and stops the pipeline.
 */
export class AsyncResolversDisposableParent<
  T,
> extends ResolversDisposableParent<IYieldedAsyncGenerator<T>> {
  /**
   * This step, as the step after it, or this resolver, reads it: returning
   * it returns every step of the pipeline, at once.
   */
  protected readonly step: IYieldedSource<true, T>;

  constructor(
    generator: IYieldedAsyncGenerator<T>,
    source?: IPipelineSource,
    before?: IStoppable,
  ) {
    super(generator, source);
    // A ParallelGenerator is a step itself: it stops the step before it at
    // once, and reads nothing once it's stopped.
    this.step =
      "stopped" in generator && !before
        ? (generator as IYieldedSource<true, T>)
        : asyncStep(generator, before, source);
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
  protected override dispose(): void {
    this.step.stop().catch(ignore);
  }

  /** Stops the pipeline, and waits until it's closed. */
  protected override async disposeAsync(): Promise<void> {
    await this.step.stop();
  }

  /**
   * Runs `resolver` over the pipeline, and returns it once it settles. With a
   * signal, the run rejects at once at the abort, and the resolver's reads
   * reject from then on, so a resolver still running doesn't take the end of
   * the run for the end of the items.
   */
  protected async resolve<TArgs extends any[], TReturn>(
    resolver: (
      generator: IYieldedSource<true, T>,
      ...args: TArgs
    ) => Promise<TReturn>,
    ...args: TArgs
  ): Promise<TReturn> {
    try {
      const watch = this.#watch();
      if (!watch) return await resolver(this.step, ...args);
      try {
        return await watch.race(resolver(watch.after(this.step), ...args));
      } finally {
        watch.stop();
      }
    } finally {
      this.dispose();
    }
  }

  /**
   * Iterates `step`, the end of the pipeline, as one run, and stops the
   * pipeline once the iteration ends. With a signal, a read under way at
   * the abort rejects at once.
   */
  protected async *iterate<TItem>(
    step: IYieldedSource<true, TItem>,
  ): AsyncGenerator<TItem, void, undefined> {
    const watch = this.#watch();
    const items = watch ? watch.reads(step) : step;
    try {
      while (true) {
        const result = await items.next();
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
    const watch = this.#watch();
    if (!watch) return this.step.next();
    try {
      return await watch.race(this.step.next());
    } finally {
      watch.stop();
    }
  }

  /**
   * Watches the signal for one run: one `abort` listener, which stops the
   * pipeline. `race(promise)` rejects with the signal's reason once it has
   * aborted, `reads(step)` is `step` with every read raced so, `after(step)`
   * is `step` with every read that ends after the abort rejecting with its
   * reason, and `stop()` removes the listener. `undefined` without a signal.
   * If the signal has already aborted, it stops the pipeline and throws the
   * reason.
   */
  #watch() {
    const { signal } = this;
    if (!signal) return undefined;
    if (signal.aborted) {
      this.dispose();
      throw signal.reason;
    }
    const { promise: aborted, reject } = Promise.withResolvers<never>();
    aborted.catch(ignore);
    const onAbort = () => {
      reject(signal.reason);
      this.dispose();
    };
    signal.addEventListener("abort", onAbort);
    const race = <TValue>(promise: Promise<TValue>): Promise<TValue> => {
      // Once the abort wins, what `promise` settles with goes nowhere. The
      // abort comes first, so it wins when both have settled: a read the
      // abort returned gives `done`.
      promise.catch(ignore);
      return Promise.race([aborted, promise]);
    };
    const withReads = <TItem>(
      step: IYieldedSource<true, TItem>,
      next: () => Promise<IteratorResult<TItem, void>>,
    ): IYieldedSource<true, TItem> => ({
      get stopped() {
        return step.stopped;
      },
      next,
      stop: () => step.stop(),
      return: () => step.return(),
      throw: (error) => step.throw(error),
      [Symbol.asyncIterator]() {
        return this;
      },
      [Symbol.asyncDispose]: () => step[Symbol.asyncDispose](),
    });
    const checked = <TResult>(result: TResult): TResult => {
      if (signal.aborted) throw signal.reason;
      return result;
    };
    return {
      race,
      reads: <TItem>(step: IYieldedSource<true, TItem>) =>
        withReads(step, () => race(step.next())),
      after: <TItem>(step: IYieldedSource<true, TItem>) =>
        withReads(step, () => step.next().then(checked)),
      stop: () => signal.removeEventListener("abort", onAbort),
    };
  }
}
