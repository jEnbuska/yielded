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

export type IParallelGeneratorState = "running" | "done" | "aborted";

/** What one `onNext` call can ask of the parallel step it runs in. */
export type IParallelStep = {
  /**
   * Ends the step after the items this call yields: the steps before it are
   * returned at once, no `onNext` call starts after it, and what the other
   * calls yield or throw from now on is dropped (`take`, `takeWhile`).
   */
  stop(): void;
  /** Whether this call's items are dropped: the step stopped or was returned. */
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
