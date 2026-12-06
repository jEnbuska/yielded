import type { IYieldedFlow } from "../../flows/types.ts";
import type { IYieldedAsyncGenerator } from "../../flows/async/types.ts";
import type { IYieldedSyncGenerator } from "../../flows/sync/types.ts";
import { type IParallelResolverSubConfig } from "../../flows/parallel/ParallelGeneratorResolver.ts";
import type { IResolverResult } from "../types.ts";

export interface IYieldedToSet<T, TFlow extends IYieldedFlow> {
  toSet(): IResolverResult<Set<T>, TFlow>;
}

export function toSetSync<T>(generator: IYieldedSyncGenerator<T>): Set<T> {
  return new Set(generator);
}
export async function toSetAsync<T>(
  generator: IYieldedAsyncGenerator<T>,
): Promise<Set<T>> {
  const set = new Set<T>();
  for await (const next of generator) set.add(next);
  return set;
}

export function toSetParallel<T>(): IParallelResolverSubConfig<T, Set<T>> {
  const set = new Set<T>();
  return {
    name: "toSet",
    onNext(value) {
      set.add(value);
    },
    onDone(resolve) {
      resolve(set);
    },
  };
}
