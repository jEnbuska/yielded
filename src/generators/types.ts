import type { IYieldedFlow } from "../general/types.ts";
import type { IYieldedToSet } from "../resolvers/toSet/index.ts";
import type { IYieldedDrop } from "../operators/drop/index.ts";
import type { IYieldedDropLast } from "../operators/dropLast/index.ts";
import type { IYieldedFilter } from "../operators/filter/index.ts";
import type { IYieldedFlat } from "../operators/flat/index.ts";
import type { IYieldedFlatMap } from "../operators/flatMap/index.ts";
import type { IYieldedMap } from "../operators/map/index.ts";
import type { IYieldedMapPairwise } from "../operators/mapPairwise/index.ts";
import type { IYieldedTake } from "../operators/take/index.ts";
import type { IYieldedTap } from "../operators/tap/index.ts";
import type { IYieldedAsyncGenerator } from "./async/types.ts";
import type { IYieldedParallelGenerator } from "./parallel/types.ts";
import type { IYieldedSyncGenerator } from "./sync/types.ts";

export type IYieldedGenerator<
  T,
  TFlow extends IYieldedFlow,
> = TFlow extends "async"
  ? IYieldedAsyncGenerator<T>
  : TFlow extends "parallel"
    ? IYieldedParallelGenerator<T>
    : IYieldedSyncGenerator<T>;

export type ICallbackReturn<
  T,
  TFlow extends IYieldedFlow,
> = TFlow extends "sync" ? T : Promise<T> | T;

export interface ISharedYieldedOperations<T, TFlow extends IYieldedFlow>
  extends
    IYieldedDrop<T, TFlow>,
    IYieldedDropLast<T, TFlow>,
    IYieldedTake<T, TFlow>,
    IYieldedFilter<T, TFlow>,
    IYieldedMap<T, TFlow>,
    IYieldedFlatMap<T, TFlow>,
    IYieldedFlat<T, TFlow>,
    IYieldedTap<T, TFlow>,
    IYieldedToSet<T, TFlow>,
    IYieldedMapPairwise<T, TFlow> {}
