import type { IYieldedBatch } from "../generators/apply/batch.ts";
import type { IYieldedParallel } from "../generators/apply/parallel.ts";
import type { IYieldedTakeWhile } from "../generators/apply/takeWhile.ts";
import type { ISharedYieldedOperations } from "../generators/types.ts";
import type { IAsyncYieldedResolver } from "../resolvers/async/types.ts";

export interface IAsyncYielded<T>
  extends
    ISharedYieldedOperations<T, "async">,
    IYieldedTakeWhile<T, "async">,
    IYieldedBatch<T, "async">,
    IAsyncYieldedResolver<T>,
    IYieldedParallel<T> {}
