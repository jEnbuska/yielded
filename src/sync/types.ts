import type { IYieldedAwaited } from "../generators/apply/awaited.ts";
import type { IYieldedBatch } from "../generators/apply/batch.ts";
import type { IYieldedParallel } from "../generators/apply/parallel.ts";
import type { IYieldedTakeWhile } from "../generators/apply/takeWhile.ts";
import type { ISharedYieldedOperations } from "../generators/types.ts";
import type { IYieldedResolver } from "../resolvers/sync/types.ts";

export interface IYielded<T>
  extends
    ISharedYieldedOperations<T, "sync">,
    IYieldedTakeWhile<T, "sync">,
    IYieldedBatch<T, "sync">,
    IYieldedResolver<T>,
    IYieldedAwaited<T>,
    IYieldedParallel<T> {}
