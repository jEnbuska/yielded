import type { IYieldedAwaited } from "../../operators/awaited/index.ts";
import type { IYieldedBatch } from "../../operators/batch/index.ts";
import type { IYieldedParallel } from "../../operators/parallel/index.ts";
import type { IYieldedTakeWhile } from "../../operators/takeWhile/index.ts";
import type { ISharedYieldedOperations } from "../../operators/types.ts";
import type { IYieldedResolver } from "./resolverTypes.ts";

export interface IYielded<T>
  extends
    ISharedYieldedOperations<T, "sync">,
    IYieldedTakeWhile<T, "sync">,
    IYieldedBatch<T, "sync">,
    IYieldedResolver<T>,
    IYieldedAwaited<T>,
    IYieldedParallel<T> {}
