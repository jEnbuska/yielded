import type { IYieldedAwaited } from "../generators/apply/awaited.ts";
import type { IYieldedParallel } from "../generators/apply/parallel.ts";
import type { IYieldedTakeWhile } from "../generators/apply/takeWhile.ts";
import type { ISharedYieldedOperations } from "../generators/types.ts";
import type { IYieldedResolver } from "../resolvers/sync/types.ts";

export interface IYielded<T>
  extends
    ISharedYieldedOperations<T, "sync">,
    IYieldedTakeWhile<T, "sync">,
    IYieldedResolver<T>,
    IYieldedAwaited<T>,
    IYieldedParallel<T> {}
