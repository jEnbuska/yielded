import type { IYieldedFlow } from "../../general/types.ts";
import {
  assertIsValidParallel,
  throttle,
} from "../../general/utils/parallel.ts";
import type { PipeSignal } from "../source.ts";
import type { IYieldedGenerator } from "../types.ts";
import { ParallelAbortError } from "./ParallelAbortError.ts";
import type {
  IParallelGeneratorName,
  IParallelGeneratorOnDone,
  IParallelGeneratorOnNext,
  IParallelGeneratorState,
  IYieldedParallelGenerator,
  OnNextGenerator,
  OnNextIterable,
} from "./types.ts";

const returnResult: IteratorReturnResult<void | undefined> = {
  done: true,
  value: undefined,
};

export class ParallelGenerator<
  T,
  TOut,
> implements IYieldedParallelGenerator<TOut> {
  #state: IParallelGeneratorState = "running";

  #error?: any;

  readonly #onNext: IParallelGeneratorOnNext<T, TOut>;

  readonly #onDone?: IParallelGeneratorOnDone<TOut>;

  #queue: Array<PromiseWithResolvers<IteratorResult<TOut, void>>> = [];

  #pendingWork: Promise<any>[] = [];

  #pendingDraining: Promise<any>[] = [];

  #doneResolvable: PromiseWithResolvers<void> & { resolved?: boolean } =
    Promise.withResolvers<void>();

  readonly #parallel: number;

  readonly #buffer: Array<OnNextGenerator<TOut>> = [];

  readonly #generator: IYieldedParallelGenerator<T>;

  readonly #signal?: PipeSignal;

  static create<T, TOut = T>(options: {
    name: IParallelGeneratorName;
    generator: IYieldedGenerator<T, IYieldedFlow>;
    onNext?: IParallelGeneratorOnNext<T, TOut>;
    onDone?: IParallelGeneratorOnDone<TOut>;
    parallel: number;
    /** The pipeline's signal, whose abort stops this step as `return()`
     * does. */
    signal?: PipeSignal;
  }): IYieldedParallelGenerator<TOut> {
    const {
      generator,
      parallel,
      onNext = ParallelGenerator.#defaultOnNext<TOut>,
      onDone,
      name,
      signal,
    } = options as any;
    return new ParallelGenerator<T, TOut>(
      name,
      generator,
      parallel,
      onNext,
      onDone,
      signal,
    );
  }

  static async *#defaultOnNext<T>(next: Promise<T> | T): OnNextIterable<T> {
    yield next;
  }

  private constructor(
    _name: IParallelGeneratorName,
    generator: IYieldedParallelGenerator<T>,
    parallel: number,
    onNext: IParallelGeneratorOnNext<T, TOut>,
    onDone: IParallelGeneratorOnDone<TOut> | undefined,
    signal: PipeSignal | undefined,
  ) {
    assertIsValidParallel(parallel);
    this.#generator = generator;
    this.#onNext = onNext;
    this.#onDone = onDone;
    this.#parallel = parallel;
    this.#signal = signal;
    this.next = throttle(this.#parallel, this.next.bind(this));
  }

  // ---------------- AsyncGenerator ----------------

  [Symbol.asyncIterator]() {
    return this;
  }

  async [Symbol.asyncDispose]() {
    this.#setState("aborted");
  }

  async return(): Promise<IteratorReturnResult<void | undefined>> {
    this.#setState("aborted");
    return returnResult;
  }

  async throw(err: unknown): Promise<IteratorReturnResult<void | undefined>> {
    this.#setState("aborted");
    throw err;
  }

  #setState(state: IParallelGeneratorState) {
    switch (state) {
      case "running":
        throw new Error('Cannot transition to "running" state');
      case "done": {
        this.#state = state;
        return;
      }
      case "aborted": {
        if (this.#state === "aborted") return;
        this.#state = state;
        const closing = this.#generator.return?.();
        // The resolver that stopped the pipeline gets an error from closing
        // the source from the signal's abort (#304): don't leave it unhandled.
        if (closing instanceof Promise) closing.catch(() => {});
        for (const next of this.#queue) {
          if (this.#error) {
            next.reject(this.#error);
          } else {
            next.resolve(returnResult);
          }
        }
        for (const buffered of this.#buffer.splice(0)) {
          ParallelGenerator.#close(buffered);
        }
        break;
      }
      default:
        throw new Error("Invalid state transition to " + state);
    }
  }

  // Closes an onNext generator that the abort leaves open, so what it reads
  // (flatMap's inner iterable) is closed too and its finally blocks run.
  static #close(generator: OnNextGenerator<unknown>) {
    generator.return(undefined).catch(() => {});
  }

  #getState() {
    // The pipeline's signal aborts this step as `return()` does, without
    // waiting for `return()` to reach it: an `awaited()` after it passes
    // `return()` on only once its own wait is over.
    if (this.#signal?.aborted) this.#setState("aborted");
    return this.#state;
  }

  async next(): Promise<IteratorResult<TOut, void>> {
    if (this.#error) throw this.#error;
    if (this.#getState() === "aborted") return returnResult;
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

  #handleError = async (error: any) => {
    if (this.#getState() === "aborted") return;
    if (error instanceof ParallelAbortError) {
      this.#setState("aborted");
    } else {
      this.#error = error;
      this.#setState("aborted");
    }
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
        if (this.#getState() === "aborted") return returnResult;
        const generator = this.#onNext(next.value);
        const nextProvided = await generator.next();
        if (this.#getState() === "aborted") {
          ParallelGenerator.#close(generator);
          return returnResult;
        }
        if (!nextProvided.done) {
          this.#buffer.push(generator);
          return nextProvided;
        }
        if (nextProvided.value === "STOP") {
          void this.#generator.return?.();
          return this.#handleDone(resolve);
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
    if (this.#getState() === "aborted") return returnResult;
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
    return returnResult;
  }

  static #asNotStopIteratorReturnResult<T>(
    result: IteratorResult<T, void | "STOP">,
  ): IteratorResult<T, void> {
    if (result.done) {
      if (result.value === undefined) return result as IteratorResult<T, void>;
      throw new Error(
        "Value can only be returned from generator's when nothing is yielded",
      );
    }
    return result;
  }

  async #drainBuffered(): Promise<IteratorResult<TOut, void>> {
    while (true) {
      if (this.#getState() === "aborted") return returnResult;
      if (!this.#buffer.length) {
        const promisesToRace: Array<Promise<any>> = [];
        if (!this.#doneResolvable.resolved) {
          promisesToRace.push(this.#doneResolvable.promise);
        }
        promisesToRace.push(...this.#pendingWork);
        promisesToRace.push(...this.#pendingDraining);
        if (!promisesToRace.length) return returnResult;
        await Promise.race(promisesToRace);
      } else {
        const resolve = this.#registerDrainBuffer();
        let next: IteratorResult<TOut, void> = returnResult;
        while (this.#buffer.length && this.#getState() !== "aborted") {
          const iterable = this.#buffer.shift()!;
          next = ParallelGenerator.#asNotStopIteratorReturnResult(
            await iterable.next(),
          );
          if (next.done) continue;
          if (this.#getState() === "aborted") {
            ParallelGenerator.#close(iterable);
            next = returnResult;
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
