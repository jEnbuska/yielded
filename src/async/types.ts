import type { IYieldedLift } from "../generators/apply/lift.ts";
import type { IYieldedParallel } from "../generators/apply/parallel.ts";
import type { ISharedYieldedOperations } from "../generators/types.ts";
import type { IAsyncYieldedResolver } from "../resolvers/async/types.ts";

export interface IAsyncYielded<T>
  extends
    ISharedYieldedOperations<T, "async">,
    IYieldedLift<T, "async">,
    IAsyncYieldedResolver<T>,
    IYieldedParallel<T> {}
