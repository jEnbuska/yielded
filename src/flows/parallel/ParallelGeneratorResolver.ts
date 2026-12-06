import { assertIsValidParallel } from "../../utils/parallel.ts";
import type { IPipelineSignal } from "../../pipeline/PipelineSignal.ts";
import type { IYieldedParallelGenerator } from "./types.ts";
import type { ISharedYieldedResolver } from "../../resolvers/types.ts";
import { ignoreError } from "../../utils/ignoreError.ts";

type IResolveCallback<TReturn> = (value: TReturn) => void;

type IParallelResolverOnNext<T, TReturn> = (
  value: T,
  resolve: IResolveCallback<TReturn>,
) => unknown;

type IParallelResolverOnDone<TReturn> = (
  resolve: IResolveCallback<TReturn>,
) => unknown;

export type IParallelResolverName =
  | keyof ISharedYieldedResolver<any, "parallel">
  | "toSortedIncrementally"
  | "_test";

type IParallelResolverArguments<T, TReturn> = {
  generator: IYieldedParallelGenerator<T>;
  parallelCount: number;
  onNext?: IParallelResolverOnNext<T, TReturn>;
  onDone?: IParallelResolverOnDone<TReturn>;
  name: IParallelResolverName;
  /**
   * The pipeline's signal, which it aborts once it resolves, to stop the
   * steps before it and close the source. Only `parallelToAwaited`'s loop,
   * which isn't a resolver, gives none: the steps after it go on with what
   * it has buffered.
   */
  signal?: IPipelineSignal;
};

export type IParallelResolverSubConfig<T, TReturn> = Pick<
  IParallelResolverArguments<T, TReturn>,
  "onNext" | "onDone" | "name"
>;

type IParallelResolverState = "running" | "depleted" | "resolved" | "rejected";

export class ParallelGeneratorResolver<T, TReturn> {
  readonly #parallelCount: number;

  readonly #generator: IYieldedParallelGenerator<T>;

  readonly #onNext?: IParallelResolverOnNext<T, TReturn>;

  readonly #onDone?: IParallelResolverOnDone<TReturn>;

  readonly #signal?: IPipelineSignal;

  readonly #resolvable = Promise.withResolvers<TReturn>();

  #onNextResolvable = Promise.withResolvers<void>();

  #state: IParallelResolverState = "running";

  #running = 0;

  private constructor(
    _name: IParallelResolverName,
    generator: IYieldedParallelGenerator<T>,
    parallelCount: number,
    onNext?: IParallelResolverOnNext<T, TReturn>,
    onDone?: IParallelResolverOnDone<TReturn>,
    signal?: IPipelineSignal,
  ) {
    assertIsValidParallel(parallelCount);
    this.#parallelCount = parallelCount;
    this.#generator = generator;
    this.#onNext = onNext;
    this.#onDone = onDone;
    this.#signal = signal;
  }

  #reject = (error: any) => {
    if (this.#state !== "running" && this.#state !== "depleted") return;
    this.#state = "rejected";
    this.#resolvable.reject(error);
    // The run has rejected: an error from closing has no caller left to reach.
    this.#generator.return().catch(ignoreError);
    this.#onNextResolvable.resolve();
  };

  #resolve = async (value: TReturn | PromiseLike<TReturn>) => {
    if (this.#state !== "running" && this.#state !== "depleted") return;
    this.#state = "resolved";
    try {
      // Stops the steps before it and closes the source, and rejects with an
      // error from closing it (#304).
      await this.#signal?.abort();
    } catch (error) {
      this.#resolvable.reject(error);
      return;
    }
    this.#resolvable.resolve(value);
  };

  static run<T, TReturn = T>(
    options: IParallelResolverArguments<T, TReturn>,
  ): Promise<TReturn> {
    const { generator, parallelCount, onNext, onDone, name, signal } = options;
    return new ParallelGeneratorResolver<T, TReturn>(
      name,
      generator,
      parallelCount,
      onNext,
      onDone,
      signal,
    ).run();
  }

  protected async run(): Promise<TReturn> {
    try {
      while (this.#state === "running") {
        this.#running++;
        this.#onNextResolvable = Promise.withResolvers<void>();
        void this.#generator.next().then(this.#handleNext).catch(this.#reject);
        if (this.#running < this.#parallelCount) continue;
        await this.#onNextResolvable.promise;
        this.#onNextResolvable = Promise.withResolvers<void>();
      }
      while (this.#state === "depleted") {
        if (!this.#running) {
          await Promise.resolve(this.#onDone?.(this.#resolve)).catch(
            this.#reject,
          );
          this.#state = "resolved";
        } else {
          await this.#onNextResolvable.promise;
          this.#onNextResolvable = Promise.withResolvers<void>();
        }
      }
    } catch (error) {
      this.#reject(error);
    }
    return this.#resolvable.promise;
  }

  #handleNext = async (result: IteratorResult<T, void>) => {
    if (result.done) {
      if (this.#state === "running") {
        this.#state = "depleted";
      }
    } else {
      await this.#onNext?.(result.value, this.#resolve);
    }
    this.#running--;
    this.#onNextResolvable.resolve();
  };
}
