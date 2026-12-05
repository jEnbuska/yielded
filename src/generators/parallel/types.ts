import type { ISharedYieldedOperations } from "../types.ts";

export type IYieldedParallelGenerator<TOut = unknown> = AsyncGenerator<
  TOut,
  undefined | void,
  void
>;

export type OnNextGenerator<TOut> = AsyncGenerator<
  TOut,
  undefined | void,
  void | undefined
>;

export type OnNextIterable<TOut> = AsyncIteratorObject<
  TOut,
  undefined | void,
  undefined | void
>;

/**
 * `done`: its input ended, or an `onNext` call ended it, and it yields what
 * it still holds. `stopped`: stopped by the steps after it or the run, or
 * failed, and it reads and yields nothing more (src/STOPPING.md).
 */
export type IParallelGeneratorState = "running" | "done" | "stopped";

/** What one `onNext` call can ask of the parallel step it runs in. */
export type IParallelStep = {
  /**
   * Ends the step once the `onNext` calls under way have finished: the steps
   * before it are stopped at once, and no `onNext` call starts after it
   * (`take`, `takeWhile`).
   */
  stop(): void;
  /**
   * Whether the step has ended or been stopped. A call reads it when it
   * resumes, to drop what came after the stop: only the call knows whether
   * its item did (`takeWhile`, `flatMap`).
   */
  readonly stopped: boolean;
};

export type IParallelGeneratorOnNext<T, TOut> = (
  value: T,
  step: IParallelStep,
) => OnNextGenerator<TOut>;

export type IParallelGeneratorOnDone<TOut> = () => OnNextGenerator<TOut>;

export type IParallelGeneratorSubConfig<T, TOut = T> = {
  onNext?: IParallelGeneratorOnNext<T, TOut>;
  onDone?: IParallelGeneratorOnDone<TOut>;
  /** Whether `onNext` is called one item at a time, in the order they arrive. */
  oneAtATime?: boolean;
  name: IParallelGeneratorName;
};

export type IParallelGeneratorName =
  | keyof ISharedYieldedOperations<any, any>
  | "parallel"
  | "awaited"
  | "_test";
