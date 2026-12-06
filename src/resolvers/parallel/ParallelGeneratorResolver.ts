import { assertIsValidParallel } from "../../general/utils/parallel.ts";
import type { PipeSignal } from "../../general/PipeSignal.ts";
import type { IYieldedParallelGenerator } from "../../generators/parallel/types.ts";
import type { ISharedYieldedResolver } from "../types.ts";
import { ignoreError } from "../../general/utils/ignoreError.ts";

type ResolveCallback<TReturn> = (value: TReturn) => void;

type OnNext<T, TReturn> = (
  value: T,
  resolve: ResolveCallback<TReturn>,
) => unknown;

type OnDone<TReturn> = (resolve: ResolveCallback<TReturn>) => unknown;

export type IParallelResolverName =
  | keyof ISharedYieldedResolver<any, "parallel">
  | "toSortedIncrementally"
  | "_test";

type IParallelResolversArguments<T, TReturn> = {
  generator: IYieldedParallelGenerator<T>;
  parallel: number;
  onNext?: OnNext<T, TReturn>;
  onDone?: OnDone<TReturn>;
  name: IParallelResolverName;
  /**
   * The pipeline's signal, which it aborts once it resolves, to stop the
   * steps before it and close the source. Only `parallelToAwaited`'s loop,
   * which isn't a resolver, gives none: the steps after it go on with what
   * it has buffered.
   */
  signal?: PipeSignal;
};

export type IParallelResolverSubConfig<T, TReturn> = Pick<
  IParallelResolversArguments<T, TReturn>,
  "onNext" | "onDone" | "name"
>;

type ParallelGeneratorResolverState =
  | "running"
  | "depleted"
  | "resolved"
  | "rejected";

export class ParallelGeneratorResolver<T, TReturn> {
  readonly #parallel: number;

  readonly #generator: IYieldedParallelGenerator<T>;

  readonly #onNext?: OnNext<T, TReturn>;

  readonly #onDone?: OnDone<TReturn>;

  readonly #signal?: PipeSignal;

  readonly #resolvable = Promise.withResolvers<TReturn>();

  #onNextResolvable = Promise.withResolvers<void>();

  #state: ParallelGeneratorResolverState = "running";

  #running = 0;

  private constructor(
    _name: IParallelResolverName,
    generator: IYieldedParallelGenerator<T>,
    parallel: number,
    onNext?: OnNext<T, TReturn>,
    onDone?: OnDone<TReturn>,
    signal?: PipeSignal,
  ) {
    assertIsValidParallel(parallel);
    this.#parallel = parallel;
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
    options: IParallelResolversArguments<T, TReturn>,
  ): Promise<TReturn> {
    const { generator, parallel, onNext, onDone, name, signal } = options;
    return new ParallelGeneratorResolver<T, TReturn>(
      name,
      generator,
      parallel,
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
        if (this.#running < this.#parallel) continue;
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
