import type { IYieldedGenerator } from "../../generators/types.ts";
import type { IYieldedToSortedIncrementally } from "../apply/toSortedIncrementally.ts";
import type { ISharedYieldedResolver } from "../types.ts";

export interface IParallelYieldedResolver<T>
  extends
    ISharedYieldedResolver<T, "parallel">,
    IYieldedToSortedIncrementally<T> {
  [Symbol.asyncDispose](): Promise<void>;
  [Symbol.asyncIterator](): IYieldedGenerator<T, "parallel">;
}
