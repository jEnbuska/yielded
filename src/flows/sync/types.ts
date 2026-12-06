import type { IYieldedAwaited } from "../../operators/awaited/index.ts";
import type { IYieldedBatch } from "../../operators/batch/index.ts";
import type { IYieldedParallel } from "../../operators/parallel/index.ts";
import type { IYieldedTakeWhile } from "../../operators/takeWhile/index.ts";
import type { ISharedYieldedOperations } from "../../operators/types.ts";
import type { IYieldedReduce } from "../../resolvers/reduce/index.ts";
import type { ISharedYieldedResolver } from "../../resolvers/types.ts";

export interface IYielded<T>
  extends
    ISharedYieldedOperations<T, "sync">,
    IYieldedTakeWhile<T, "sync">,
    IYieldedBatch<T, "sync">,
    IYieldedResolver<T>,
    IYieldedAwaited<T>,
    IYieldedParallel<T> {}

export interface IYieldedResolver<T>
  extends ISharedYieldedResolver<T, "sync">, IYieldedReduce<T, "sync"> {
  next(value?: undefined): IteratorResult<T, void | undefined>;
  return(value?: undefined): IteratorResult<T, void | undefined>;
  throw(e: any): IteratorResult<T, void | undefined>;
  [Symbol.dispose](): void;
  [Symbol.iterator](): Generator<T, void | undefined, void | undefined>;
}

export type IYieldedSyncGenerator<TOut = unknown> = IteratorObject<
  TOut,
  void,
  void
>;
