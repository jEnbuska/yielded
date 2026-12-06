import type { IYieldedReduce } from "../../resolvers/reduce/index.ts";
import type { IYieldedToSortedIncrementally } from "../../resolvers/toSortedIncrementally/index.ts";
import type { ISharedYieldedResolver } from "../../resolvers/types.ts";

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
