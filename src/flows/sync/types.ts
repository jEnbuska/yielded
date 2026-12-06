import type { IYieldedAwaited } from "../../operators/awaited/index.ts";
import type { IYieldedBatch } from "../../operators/batch/index.ts";
import type { IYieldedParallel } from "../../operators/parallel/index.ts";
import type { IYieldedTakeWhile } from "../../operators/takeWhile/index.ts";
import type { ISharedYieldedOperations } from "../../operators/types.ts";
import type { IYieldedReduce } from "../../resolvers/reduce/index.ts";
import type { ISharedYieldedResolver } from "../../resolvers/types.ts";
import type { INoValue } from "../types.ts";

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
  next(value?: undefined): IteratorResult<T, INoValue>;
  return(value?: undefined): IteratorResult<T, INoValue>;
  throw(e: any): IteratorResult<T, INoValue>;
  [Symbol.dispose](): void;
  [Symbol.iterator](): Generator<T, INoValue, INoValue>;
}

export type IYieldedSyncGenerator<TOut = unknown> = IteratorObject<
  TOut,
  void,
  void
>;
