import type { ISharedYieldedOperations } from "../../operators/types.ts";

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

export type IParallelGeneratorOnNext<T, TOut> = (
  value: T,
) => OnNextGenerator<TOut>;

export type IParallelGeneratorOnDone<TOut> = () => OnNextGenerator<TOut>;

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
