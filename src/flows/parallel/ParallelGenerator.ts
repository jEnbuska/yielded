import type { IYieldedFlow, IYieldedGenerator, INoValue } from "../types.ts";
import { assertIsValidParallel, throttle } from "../../utils/parallel.ts";
import type { IPipelineSignal } from "../../pipeline/PipelineSignal.ts";
import type { IYieldedParallelGenerator } from "./types.ts";
import type { ISharedYieldedOperations } from "../../operators/types.ts";
import { ignoreError } from "../../utils/ignoreError.ts";
import { doneResult } from "../../utils/doneResult.ts";

export type IOnNextGenerator<TOut> = AsyncGenerator<TOut, INoValue, INoValue>;

export type IOnNextIterable<TOut> = AsyncIteratorObject<
  TOut,
  INoValue,
  INoValue
>;

export type IParallelGeneratorState = "running" | "done" | "aborted";

type IPendingRead<TOut> = PromiseWithResolvers<IteratorResult<TOut, void>>;

export type IParallelGeneratorOnNext<T, TOut> = (
  value: T,
) => IOnNextGenerator<TOut>;

export type IParallelGeneratorOnDone<TOut> = () => IOnNextGenerator<TOut>;

export type IParallelGeneratorSubConfig<T, TOut = T> = {
  onNext?: IParallelGeneratorOnNext<T, TOut>;
  onDone?: IParallelGeneratorOnDone<TOut>;
  name: IParallelGeneratorName;
};

export type IParallelGeneratorName =
  | keyof ISharedYieldedOperations<any, any>
  | "parallel"
  | "awaited"
  | "_test";

export class ParallelGenerator<
  T,
  TOut,
> implements IYieldedParallelGenerator<TOut> {
  #state: IParallelGeneratorState = "running";

  readonly #onNext: IParallelGeneratorOnNext<T, TOut>;

  readonly #onDone?: IParallelGeneratorOnDone<TOut>;

  #queue: Array<IPendingRead<TOut>> = [];

  #pendingWork: Promise<any>[] = [];

  #pendingDraining: Promise<any>[] = [];

  #doneResolvable: PromiseWithResolvers<void> & { resolved?: boolean } =
    Promise.withResolvers<void>();

  readonly #parallelCount: number;

  readonly #buffer: Array<IOnNextGenerator<TOut>> = [];

  readonly #generator: IYieldedParallelGenerator<T>;

  readonly #signal: IPipelineSignal;

  /** Set on the first `next()`: it reacts to the signal's abort from then. */
  #listening = false;

  static create<T, TOut = T>(options: {
    name: IParallelGeneratorName;
    generator: IYieldedGenerator<T, IYieldedFlow>;
    onNext?: IParallelGeneratorOnNext<T, TOut>;
    onDone?: IParallelGeneratorOnDone<TOut>;
    parallelCount: number;
    /** The pipeline's signal, whose abort stops this step as `return()`
     * does. */
    signal: IPipelineSignal;
  }): IYieldedParallelGenerator<TOut> {
    const {
      generator,
      parallelCount,
      onNext = ParallelGenerator.#defaultOnNext<TOut>,
      onDone,
      name,
      signal,
    } = options as any;
    return new ParallelGenerator<T, TOut>(
      name,
      generator,
      parallelCount,
      onNext,
      onDone,
      signal,
    );
  }

  static async *#defaultOnNext<T>(next: Promise<T> | T): IOnNextIterable<T> {
    yield next;
  }

  private constructor(
    _name: IParallelGeneratorName,
    generator: IYieldedParallelGenerator<T>,
    parallelCount: number,
    onNext: IParallelGeneratorOnNext<T, TOut>,
    onDone: IParallelGeneratorOnDone<TOut> | undefined,
    signal: IPipelineSignal,
  ) {
    assertIsValidParallel(parallelCount);
    this.#generator = generator;
    this.#onNext = onNext;
    this.#onDone = onDone;
    this.#parallelCount = parallelCount;
    this.#signal = signal;
    this.next = throttle(this.#parallelCount, this.next.bind(this));
  }

  // ---------------- AsyncIteratorObject ----------------

  [Symbol.asyncIterator]() {
    return this;
  }

  async [Symbol.asyncDispose]() {
    this.#setState("aborted");
  }

  async return(): Promise<IteratorReturnResult<INoValue>> {
    this.#setState("aborted");
    return doneResult();
  }

  #setState(state: IParallelGeneratorState) {
    switch (state) {
      case "running":
        throw new Error('Cannot transition to "running" state');
      case "done": {
        this.#state = state;
        return;
      }
      case "aborted":
        return this.#stop((read) => read.resolve(doneResult()));
      default:
        throw new Error("Invalid state transition to " + state);
    }
  }

  /**
   * Stops the step: closes what it reads and the onNext generators it
   * buffers, and settles each read still waiting with `settle`. A read after
   * it gets done.
   */
  #stop(settle: (read: IPendingRead<TOut>) => void) {
    if (this.#state === "aborted") return;
    this.#state = "aborted";
    const closing = this.#generator.return?.();
    // The resolver that stopped the pipeline gets an error from closing
    // the source from the signal's abort (#304): don't leave it unhandled.
    if (closing instanceof Promise) closing.catch(ignoreError);
    for (const read of this.#queue) settle(read);
    for (const buffered of this.#buffer.splice(0)) {
      ParallelGenerator.#close(buffered);
    }
  }

  // Closes an onNext generator that the abort leaves open, so what it reads
  // (flatMap's inner iterable) is closed too and its finally blocks run.
  static #close(generator: IOnNextGenerator<unknown>) {
    generator.return(undefined).catch(ignoreError);
  }

  #getState() {
    // The pipeline's signal aborts this step as `return()` does, without
    // waiting for `return()` to reach it: an `awaited()` after it passes
    // `return()` on only once its own wait is over.
    if (this.#signal.aborted) this.#setState("aborted");
    return this.#state;
  }

  async next(): Promise<IteratorResult<TOut, void>> {
    // It reacts to the signal's abort itself, also while the step after it
    // waits on a callback that never settles and asks for nothing (#269):
    // aborting closes what it reads and the onNext generators it buffers.
    if (!this.#listening) {
      this.#listening = true;
      this.#signal.promise.catch(() => this.#setState("aborted"));
    }
    if (this.#getState() === "aborted") return doneResult();
    const resolvable = Promise.withResolvers<IteratorResult<TOut, void>>();
    this.#queue.push(resolvable);
    if (this.#state === "done") {
      void this.#drainBuffered()
        .then(this.#onHandleNextResolved)
        .catch(this.#handleError);
    } else {
      void this.#handleNext()
        .then(this.#onHandleNextResolved)
        .catch(this.#handleError);
    }
    return resolvable.promise;
  }

  // ---------------- Internal ----------------

  #onHandleNextResolved = (result: IteratorResult<TOut, void>) => {
    const resolvable = this.#queue.shift();
    resolvable?.resolve(result);
  };

  // A failed step is done, as a native helper that threw is: the reads
  // waiting now reject with its error, whatever its value (`undefined`
  // included), and a later read gets done (#397).
  #handleError = (error: unknown) => {
    if (this.#getState() === "aborted") return;
    this.#stop((read) => read.reject(error));
  };

  async #handleNext(): Promise<IteratorResult<TOut, void>> {
    const resolve = this.#registerHandleNext();
    try {
      while (true) {
        const buffered = await this.#getNextFromBuffer();
        if (!buffered?.done) return buffered;
        if (this.#getState() !== "running") return this.#handleDone(resolve);
        const next = await this.#generator.next();

        if (next.done) return this.#handleDone(resolve);
        if (this.#getState() === "aborted") return doneResult();
        const generator = this.#onNext(next.value);
        const nextProvided = await generator.next();
        if (this.#getState() === "aborted") {
          ParallelGenerator.#close(generator);
          return doneResult();
        }
        if (!nextProvided.done) {
          this.#buffer.push(generator);
          return nextProvided;
        }
        if (this.#getState() === "done") {
          return this.#handleDone(resolve);
        }
      }
    } finally {
      resolve();
    }
  }

  #registerHandleNext() {
    const { resolve, promise } = Promise.withResolvers<void>();
    const pendingWork = this.#pendingWork;
    pendingWork.push(promise);
    return function () {
      const index = pendingWork.indexOf(promise);
      void pendingWork.splice(index, 1);
      resolve();
    };
  }

  async #handleDone(resolve: () => void) {
    if (this.#getState() === "aborted") return doneResult();
    resolve();
    if (this.#getState() === "running") {
      this.#setState("done");
      while (this.#pendingWork.length) await Promise.all(this.#pendingWork);
      if (this.#onDone) {
        const iterable = this.#onDone();
        this.#buffer.push(iterable);
      }
      this.#doneResolvable.resolve();
      this.#doneResolvable.resolved = true;
    }
    return this.#drainBuffered();
  }

  async #getNextFromBuffer() {
    while (this.#buffer.length && this.#getState() !== "aborted") {
      const iterable = this.#buffer.shift()!;
      const next = await iterable.next();
      if (this.#getState() === "aborted") {
        ParallelGenerator.#close(iterable);
        break;
      }
      if (next.done) continue;
      this.#buffer.push(iterable);
      return next;
    }
    return doneResult();
  }

  async #drainBuffered(): Promise<IteratorResult<TOut, void>> {
    while (true) {
      if (this.#getState() === "aborted") return doneResult();
      if (!this.#buffer.length) {
        const promisesToRace: Array<Promise<any>> = [];
        if (!this.#doneResolvable.resolved) {
          promisesToRace.push(this.#doneResolvable.promise);
        }
        promisesToRace.push(...this.#pendingWork);
        promisesToRace.push(...this.#pendingDraining);
        if (!promisesToRace.length) return doneResult();
        await Promise.race(promisesToRace);
      } else {
        const resolve = this.#registerDrainBuffer();
        let next: IteratorResult<TOut, void> = doneResult();
        while (this.#buffer.length && this.#getState() !== "aborted") {
          const iterable = this.#buffer.shift()!;
          next = await iterable.next();
          if (next.done) continue;
          if (this.#getState() === "aborted") {
            ParallelGenerator.#close(iterable);
            next = doneResult();
            break;
          }
          // To the back, as in #getNextFromBuffer: once the source is done, the
          // inner iterables keep taking turns instead of draining one by one.
          this.#buffer.push(iterable);
          break;
        }
        resolve();
        if (!next.done) return next;
      }
    }
  }

  #registerDrainBuffer() {
    const { resolve, promise } = Promise.withResolvers<void>();
    const pendingDraining = this.#pendingDraining;
    pendingDraining.push(promise);
    return function () {
      const index = pendingDraining.indexOf(promise);
      void pendingDraining.splice(index, 1);
      resolve();
    };
  }
}
