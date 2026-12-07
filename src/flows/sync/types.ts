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
  /**
   * The last step's `return()`. Optional, as on the language's `Iterator`
   * type: with no steps, a pipeline has the methods of
   * `Iterator.from(source)`, and those of arrays, Sets, Maps and strings
   * have no `return()` (#411). After a step, there's always one.
   */
  return?(value?: undefined): IteratorResult<T, INoValue>;
  [Symbol.dispose](): void;
  [Symbol.iterator](): IteratorObject<T, INoValue, INoValue>;
}

/**
 * What `Yielded.from(generator)` gives: a pipeline with no steps, which has
 * the generator's `return()` and `throw()`, since `Iterator.from` returns a
 * generator as it is (#404). A generator that catches the error goes on.
 * After a step there's no `throw()`, as a helper has none.
 */
export interface IYieldedFromGenerator<T> extends IYielded<T> {
  return(value?: undefined): IteratorResult<T, INoValue>;
  throw(error?: unknown): IteratorResult<T, INoValue>;
}

export type IYieldedSyncGenerator<TOut = unknown> = IteratorObject<
  TOut,
  void,
  void
>;
