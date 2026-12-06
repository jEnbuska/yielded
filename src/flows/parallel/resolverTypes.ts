import type { IYieldedGenerator } from "../../operators/types.ts";
import type { IYieldedToSortedIncrementally } from "../../resolvers/toSortedIncrementally/index.ts";
import type { ISharedYieldedResolver } from "../../resolvers/types.ts";

export interface IParallelYieldedResolver<T>
  extends
    ISharedYieldedResolver<T, "parallel">,
    IYieldedToSortedIncrementally<T> {
  [Symbol.asyncDispose](): Promise<void>;
  [Symbol.asyncIterator](): IYieldedGenerator<T, "parallel">;
}
