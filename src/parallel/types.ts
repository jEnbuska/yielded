import type { IYieldedAwaited } from "../operators/awaited/index.ts";
import type { IYieldedParallel } from "../operators/parallel/index.ts";
import type { ISharedYieldedOperations } from "../generators/types.ts";
import type { IParallelYieldedResolver } from "../resolvers/parallel/types.ts";

export interface IParallelYielded<T>
  extends
    ISharedYieldedOperations<T, "parallel">,
    IParallelYieldedResolver<T>,
    IYieldedAwaited<T>,
    IYieldedParallel<T> {}
