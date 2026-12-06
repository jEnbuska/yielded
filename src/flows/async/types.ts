import type { IYieldedBatch } from "../../operators/batch/index.ts";
import type { IYieldedParallel } from "../../operators/parallel/index.ts";
import type { IYieldedTakeWhile } from "../../operators/takeWhile/index.ts";
import type { ISharedYieldedOperations } from "../../operators/types.ts";
import type { IAsyncYieldedResolver } from "./resolverTypes.ts";

export interface IAsyncYielded<T>
  extends
    ISharedYieldedOperations<T, "async">,
    IYieldedTakeWhile<T, "async">,
    IYieldedBatch<T, "async">,
    IAsyncYieldedResolver<T>,
    IYieldedParallel<T> {}
