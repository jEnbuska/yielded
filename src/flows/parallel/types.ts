import type { IYieldedAwaited } from "../../operators/awaited/index.ts";
import type { IYieldedParallel } from "../../operators/parallel/index.ts";
import type {
  ISharedYieldedOperations,
  IYieldedGenerator,
} from "../../operators/types.ts";
import type { IYieldedToSortedIncrementally } from "../../resolvers/toSortedIncrementally/index.ts";
import type { ISharedYieldedResolver } from "../../resolvers/types.ts";

export interface IParallelYielded<T>
  extends
    ISharedYieldedOperations<T, "parallel">,
    IParallelYieldedResolver<T>,
    IYieldedAwaited<T>,
    IYieldedParallel<T> {}

export interface IParallelYieldedResolver<T>
  extends
    ISharedYieldedResolver<T, "parallel">,
    IYieldedToSortedIncrementally<T> {
  [Symbol.asyncDispose](): Promise<void>;
  [Symbol.asyncIterator](): IYieldedGenerator<T, "parallel">;
}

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
