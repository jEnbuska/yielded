import type { IYieldedFlow } from "../flows/types.ts";
import type { IYieldedToSet } from "../resolvers/toSet/index.ts";
import type { IYieldedDrop } from "./drop/index.ts";
import type { IYieldedDropLast } from "./dropLast/index.ts";
import type { IYieldedFilter } from "./filter/index.ts";
import type { IYieldedFlat } from "./flat/index.ts";
import type { IYieldedFlatMap } from "./flatMap/index.ts";
import type { IYieldedMap } from "./map/index.ts";
import type { IYieldedMapPairwise } from "./mapPairwise/index.ts";
import type { IYieldedTake } from "./take/index.ts";
import type { IYieldedTap } from "./tap/index.ts";
import type { IYieldedAsyncGenerator } from "../flows/async/generatorTypes.ts";
import type { IYieldedParallelGenerator } from "../flows/parallel/generatorTypes.ts";
import type { IYieldedSyncGenerator } from "../flows/sync/generatorTypes.ts";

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
