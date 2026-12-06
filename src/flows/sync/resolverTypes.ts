import type { IYieldedReduce } from "../../resolvers/reduce/index.ts";
import type { ISharedYieldedResolver } from "../../resolvers/types.ts";

export interface IYieldedResolver<T>
  extends ISharedYieldedResolver<T, "sync">, IYieldedReduce<T, "sync"> {
  next(value?: undefined): IteratorResult<T, void | undefined>;
  return(value?: undefined): IteratorResult<T, void | undefined>;
  throw(e: any): IteratorResult<T, void | undefined>;
  [Symbol.dispose](): void;
  [Symbol.iterator](): Generator<T, void | undefined, void | undefined>;
}
