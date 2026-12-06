import type { IYieldedFlow } from "../general/types.ts";
import type { IYieldedConsume } from "./consume/index.ts";
import type { IYieldedCount } from "./count/index.ts";
import type { IYieldedEvery } from "./every/index.ts";
import type { IYieldedFind } from "./find/index.ts";
import type { IYieldedFirst } from "./first/index.ts";
import type { IYieldedForEach } from "./forEach/index.ts";
import type { IYieldedGroupBy } from "./groupBy/index.ts";
import type { IYieldedLast } from "./last/index.ts";
import type { IYieldedMaxBy } from "./maxBy/index.ts";
import type { IYieldedMinBy } from "./minBy/index.ts";
import type { IYieldedSome } from "./some/index.ts";
import type { IYieldedSumBy } from "./sumBy/index.ts";
import type { IYieldedToArray } from "./toArray/index.ts";
import type { IYieldedToLast } from "./toLast/index.ts";
import type { IYieldedToReversed } from "./toReversed/index.ts";
import type { IYieldedToSet } from "./toSet/index.ts";
import type { IYieldedToSorted } from "./toSorted/index.ts";

export interface ISharedYieldedResolver<T, TFlow extends IYieldedFlow>
  extends
    IYieldedFind<T, TFlow>,
    IYieldedMaxBy<T, TFlow>,
    IYieldedSome<T, TFlow>,
    IYieldedEvery<T, TFlow>,
    IYieldedMinBy<T, TFlow>,
    IYieldedGroupBy<T, TFlow>, //
    IYieldedCount<TFlow>,
    IYieldedSumBy<T, TFlow>,
    IYieldedToSorted<T, TFlow>,
    IYieldedToReversed<T, TFlow>,
    IYieldedToArray<T, TFlow>,
    IYieldedFirst<T, TFlow>,
    IYieldedLast<T, TFlow>,
    IYieldedToLast<T, TFlow>,
    IYieldedConsume<TFlow>,
    IYieldedForEach<T, TFlow>,
    IYieldedToSet<T, TFlow> {}

/** If 'sync' then T otherwise Promise<T> */
export type IResolverReturn<
  T,
  TFlow extends IYieldedFlow,
> = TFlow extends "sync" ? T : Promise<T>;
