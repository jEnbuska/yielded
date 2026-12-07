import type { IYieldedAwaited } from "../../operators/awaited/index.ts";
import type { IYieldedParallel } from "../../operators/parallel/index.ts";
import type { ISharedYieldedOperations } from "../../operators/types.ts";
import type { IYieldedToSortedIncrementally } from "../../resolvers/toSortedIncrementally/index.ts";
import type { ISharedYieldedResolver } from "../../resolvers/types.ts";
import type { IYieldedGenerator, INoValue } from "../types.ts";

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

export type IYieldedParallelGenerator<TOut = unknown> = AsyncIteratorObject<
  TOut,
  INoValue,
  void
>;
