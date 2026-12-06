import type { IYieldedBatch } from "../../operators/batch/index.ts";
import type { IYieldedParallel } from "../../operators/parallel/index.ts";
import type { IYieldedTakeWhile } from "../../operators/takeWhile/index.ts";
import type { ISharedYieldedOperations } from "../../operators/types.ts";
import type { IYieldedReduce } from "../../resolvers/reduce/index.ts";
import type { IYieldedToSortedIncrementally } from "../../resolvers/toSortedIncrementally/index.ts";
import type { ISharedYieldedResolver } from "../../resolvers/types.ts";

export interface IAsyncYielded<T>
  extends
    ISharedYieldedOperations<T, "async">,
    IYieldedTakeWhile<T, "async">,
    IYieldedBatch<T, "async">,
    IAsyncYieldedResolver<T>,
    IYieldedParallel<T> {}

export interface IAsyncYieldedResolver<T>
  extends
    ISharedYieldedResolver<T, "async">,
    IYieldedReduce<T, "async">,
    IYieldedToSortedIncrementally<T> {
  next(value?: undefined): Promise<IteratorResult<T, void | undefined>>;
  return(value?: undefined): Promise<IteratorResult<T, void | undefined>>;
  throw(e: any): Promise<IteratorResult<T, void | undefined>>;
  [Symbol.asyncDispose](): Promise<void>;
  [Symbol.asyncIterator](): AsyncGenerator<
    T,
    void | undefined,
    void | undefined
  >;
}

export type IYieldedAsyncGenerator<TOut = unknown> = AsyncGenerator<
  TOut,
  undefined | void,
  void
>;
