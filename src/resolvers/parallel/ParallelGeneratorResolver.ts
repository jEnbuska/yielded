import { assertIsValidParallel } from "../../general/utils/parallel.ts";
import type { IYieldedParallelGenerator } from "../../generators/parallel/types.ts";
import { oneAtATime } from "../../generators/step.ts";
import type { ISharedYieldedResolver } from "../types.ts";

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
  /** What it reads: a ParallelGenerator, or the step over one (src/STOPPING.md). */
  generator: IYieldedParallelGenerator<T> & { readonly returned?: boolean };
  parallel: number;
  onNext?: OnNext<T, TReturn>;
  onDone?: OnDone<TReturn>;
  /**
   * Whether `onNext` is called one item at a time, in the order they arrive
   * (`reduce`). Once the resolver has settled, the calls still waiting are
   * skipped.
   */
  oneAtATime?: boolean;
  name: IParallelResolverName;
};

export type IParallelResolverSubConfig<T, TReturn> = Pick<
  IParallelResolversArguments<T, TReturn>,
  "onNext" | "onDone" | "name" | "oneAtATime"
>;

const ignore = () => {};

type ParallelGeneratorResolverState =
  | "running"
  | "depleted"
  | "resolved"
  | "rejected";

export class ParallelGeneratorResolver<T, TReturn> {
  readonly #parallel: number;

  readonly #generator: IYieldedParallelGenerator<T> & {
    readonly returned?: boolean;
  };

  readonly #onNext?: OnNext<T, TReturn>;

  readonly #onDone?: OnDone<TReturn>;

  readonly #resolvable = Promise.withResolvers<TReturn>();

  #onNextResolvable = Promise.withResolvers<void>();

  #state: ParallelGeneratorResolverState = "running";

  #running = 0;

  private constructor(
    _name: IParallelResolverName,
    generator: IYieldedParallelGenerator<T> & { readonly returned?: boolean },
    parallel: number,
    onNext?: OnNext<T, TReturn>,
    onDone?: OnDone<TReturn>,
    serial = false,
  ) {
    assertIsValidParallel(parallel);
    this.#parallel = parallel;
    this.#generator = generator;
    this.#onNext =
      onNext && serial
        ? oneAtATime(async (value: T, resolve: ResolveCallback<TReturn>) => {
            // None once the resolver has settled or its input was returned.
            if (this.#settled() || this.#generator.returned) return;
            return onNext(value, resolve);
          })
        : onNext;
    this.#onDone = onDone;
  }

  #settled() {
    return this.#state !== "running" && this.#state !== "depleted";
  }

  #reject = (error: any) => {
    if (this.#settled()) return;
    this.#state = "rejected";
    this.#resolvable.reject(error);
    // The caller has its error: one from closing the pipeline goes nowhere.
    this.#generator.return().catch(ignore);
    this.#onNextResolvable.resolve();
  };

  #resolve = async (value: TReturn | PromiseLike<TReturn>) => {
    if (this.#settled()) return;
    this.#state = "resolved";
    try {
      // It returns the pipeline before it resolves, as the async flow's
      // resolvers do when they stop early: an error from closing it is what
      // the caller gets.
      await this.#generator.return();
    } catch (error) {
      this.#resolvable.reject(error);
      return;
    }
    this.#resolvable.resolve(value);
  };

  static run<T, TReturn = T>(
    options: IParallelResolversArguments<T, TReturn>,
  ): Promise<TReturn> {
    const { generator, parallel, onNext, onDone, name } = options;
    return new ParallelGeneratorResolver<T, TReturn>(
      name,
      generator,
      parallel,
      onNext,
      onDone,
      options.oneAtATime,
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
