import type { IYieldedFlow } from "../../general/types.ts";
import {
  assertIsValidParallel,
  throttle,
} from "../../general/utils/parallel.ts";
import { oneAtATime } from "../step.ts";
import type { IYieldedGenerator } from "../types.ts";
import type {
  IParallelGeneratorName,
  IParallelGeneratorOnDone,
  IParallelGeneratorOnNext,
  IParallelGeneratorState,
  IParallelStep,
  IYieldedParallelGenerator,
  OnNextGenerator,
  OnNextIterable,
} from "./types.ts";

const returnResult: IteratorReturnResult<void | undefined> = {
  done: true,
  value: undefined,
};

const ignore = () => {};

/** Calls `fn`, turning what it throws into a rejection. */
function settled(fn: () => unknown): Promise<unknown> {
  try {
    return Promise.resolve(fn());
  } catch (error) {
    return Promise.reject(error);
  }
}

type IStarted<TOut> = {
  generator: OnNextGenerator<TOut>;
  first: IteratorResult<TOut, void | undefined>;
};

export class ParallelGenerator<
  T,
  TOut,
> implements IYieldedParallelGenerator<TOut> {
  #state: IParallelGeneratorState = "running";

  #error?: any;

  /** Whether an `onNext` call stopped this step (`IParallelStep.stop`). */
  #stopped = false;

  /** Closing its input, once it has started. */
  #closingInput?: Promise<unknown>;

  /** Closing its input and the `onNext` generators it held, once returned. */
  #closed?: Promise<unknown>;

  readonly #onNext: IParallelGeneratorOnNext<T, TOut>;

  readonly #onDone?: IParallelGeneratorOnDone<TOut>;

  /**
   * For a config that's `oneAtATime`: calls `onNext` for an item and reads
   * its first item, one item at a time, unless skipped.
   */
  readonly #start?: (value: T) => Promise<IStarted<TOut> | undefined>;

  #queue: Array<PromiseWithResolvers<IteratorResult<TOut, void>>> = [];

  #pendingWork: Promise<any>[] = [];

  #pendingDraining: Promise<any>[] = [];

  #doneResolvable: PromiseWithResolvers<void> & { resolved?: boolean } =
    Promise.withResolvers<void>();

  readonly #parallel: number;

  readonly #buffer: Array<OnNextGenerator<TOut>> = [];

  readonly #generator: IYieldedParallelGenerator<T>;

  static create<T, TOut = T>(options: {
    name: IParallelGeneratorName;
    generator: IYieldedGenerator<T, IYieldedFlow> | Iterator<T>;
    onNext?: IParallelGeneratorOnNext<T, TOut>;
    onDone?: IParallelGeneratorOnDone<TOut>;
    /** Whether `onNext` is called one item at a time (`batch`). */
    oneAtATime?: boolean;
    parallel: number;
  }): ParallelGenerator<T, TOut> {
    const {
      generator,
      parallel,
      onNext = ParallelGenerator.#defaultOnNext<TOut>,
      onDone,
      oneAtATime: serial = false,
    } = options as any;
    return new ParallelGenerator<T, TOut>(
      generator,
      parallel,
      onNext,
      onDone,
      serial,
    );
  }

  static async *#defaultOnNext<T>(next: Promise<T> | T): OnNextIterable<T> {
    yield next;
  }

  private constructor(
    generator: IYieldedParallelGenerator<T>,
    parallel: number,
    onNext: IParallelGeneratorOnNext<T, TOut>,
    onDone: IParallelGeneratorOnDone<TOut> | undefined,
    serial: boolean,
  ) {
    assertIsValidParallel(parallel);
    this.#generator = generator;
    this.#onNext = onNext;
    this.#onDone = onDone;
    this.#parallel = parallel;
    this.#start = serial ? oneAtATime(this.#startOne) : undefined;
    this.next = throttle(this.#parallel, this.next.bind(this));
  }

  // ---------------- AsyncGenerator ----------------

  [Symbol.asyncIterator]() {
    return this;
  }

  /** Its state now: a method, so a read after an `await` isn't narrowed. */
  #getState(): IParallelGeneratorState {
    return this.#state;
  }

  /** Whether it has been returned or has failed (a step: src/STOPPING.md). */
  get returned(): boolean {
    return this.#getState() === "aborted";
  }

  async [Symbol.asyncDispose]() {
    await this.#abort();
  }

  /**
   * Returns this step and every step before it, at once. It settles once
   * they're closed, without waiting for the items in progress, and rejects
   * with an error from closing them.
   */
  async return(): Promise<IteratorReturnResult<void | undefined>> {
    await this.#abort();
    return returnResult;
  }

  async throw(err: unknown): Promise<IteratorReturnResult<void | undefined>> {
    this.#abort().catch(ignore);
    throw err;
  }

  async next(): Promise<IteratorResult<TOut, void>> {
    if (this.#error) throw this.#error;
    if (this.#getState() === "aborted") return returnResult;
    const resolvable = Promise.withResolvers<IteratorResult<TOut, void>>();
    this.#queue.push(resolvable);
    if (this.#getState() === "done") {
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

  /**
   * Stops at once: settles the reads waiting for it, and closes its input
   * and the `onNext` generators it holds (flatMap's inner iterables).
   */
  #abort(): Promise<unknown> {
    if (this.#getState() !== "aborted") {
      this.#state = "aborted";
      for (const next of this.#queue) {
        if (this.#error) next.reject(this.#error);
        else next.resolve(returnResult);
      }
      this.#doneResolvable.resolve();
      const buffered = this.#buffer.splice(0);
      this.#closed = Promise.all([
        this.#closeInput(),
        ...buffered.map((generator) => generator.return(undefined)),
      ]);
      this.#closed.catch(ignore);
    }
    return this.#closed!;
  }

  /** Returns its input, once. */
  #closeInput(): Promise<unknown> {
    this.#closingInput ??= settled(() => this.#generator.return?.());
    this.#closingInput.catch(ignore);
    return this.#closingInput;
  }

  #onHandleNextResolved = (result: IteratorResult<TOut, void>) => {
    const resolvable = this.#queue.shift();
    resolvable?.resolve(result);
  };

  #handleError = (error: any) => {
    this.#fail(error);
  };

  #fail(error: any) {
    if (this.#getState() === "aborted") return;
    this.#error = error;
    void this.#abort();
  }

  /**
   * Ends this step once the `onNext` calls under way have finished: returns
   * its input at once, and starts no `onNext` call after it.
   */
  #stop = () => {
    if (this.#getState() === "aborted" || this.#stopped) return;
    this.#stopped = true;
    void this.#closeInput();
  };

  /** What an `onNext` call can ask of this step. */
  readonly #step: IParallelStep = ((generator) => ({
    stop: () => generator.#stop(),
    get stopped() {
      return generator.#stopped || generator.#getState() === "aborted";
    },
  }))(this);

  #startOne = async (value: T): Promise<IStarted<TOut> | undefined> => {
    if (this.#getState() === "aborted" || this.#stopped) return undefined;
    const generator = this.#onNext(value, this.#step);
    return { generator, first: await generator.next() };
  };

  async #handleNext(): Promise<IteratorResult<TOut, void>> {
    const resolve = this.#registerHandleNext();
    try {
      while (true) {
        const buffered = await this.#getNextFromBuffer();
        if (!buffered?.done) return buffered;
        if (this.#getState() !== "running" || this.#stopped) {
          return this.#handleDone(resolve);
        }
        const next = await this.#generator.next();
        // An item that arrives once the step has stopped is dropped.
        if (next.done || this.#stopped) return this.#handleDone(resolve);
        if (this.#getState() === "aborted") return returnResult;
        let generator: OnNextGenerator<TOut>;
        let first: IteratorResult<TOut, void | undefined>;
        if (this.#start) {
          const started = await this.#start(next.value);
          if (!started) continue;
          ({ generator, first } = started);
        } else {
          generator = this.#onNext(next.value, this.#step);
          first = await generator.next();
        }
        if (this.#getState() === "aborted") {
          ParallelGenerator.#close(generator);
          continue;
        }
        if (!first.done) {
          this.#buffer.push(generator);
          return first as IteratorResult<TOut, void>;
        }
        if (this.#getState() === "done") {
          return this.#handleDone(resolve);
        }
      }
    } catch (error) {
      // Fail before this read counts as finished, so a step that has
      // stopped doesn't end before an error that came first.
      this.#fail(error);
      throw error;
    } finally {
      resolve();
    }
  }

  // Closes an onNext generator that the abort leaves open, so what it reads
  // (flatMap's inner iterable) is closed too and its finally blocks run.
  static #close(generator: OnNextGenerator<unknown>) {
    generator.return(undefined).catch(ignore);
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
      this.#state = "done";
      while (this.#pendingWork.length) await Promise.all(this.#pendingWork);
      // An input that this step returned early (`take`, `takeWhile`): an
      // error from closing it is what the reader gets, as in the async flow.
      if (this.#stopped) {
        try {
          await this.#closingInput;
        } catch (error) {
          this.#fail(error);
          return returnResult;
        }
      }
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
          next = (await iterable.next()) as IteratorResult<TOut, void>;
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
