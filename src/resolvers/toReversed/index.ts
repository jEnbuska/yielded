import type { IYieldedFlow } from "../../flows/types.ts";
import type { IYieldedAsyncGenerator } from "../../flows/async/generatorTypes.ts";
import type { IYieldedSyncGenerator } from "../../flows/sync/generatorTypes.ts";
import { type IParallelResolverSubConfig } from "../../flows/parallel/ParallelGeneratorResolver.ts";
import type { IResolverReturn } from "../types.ts";

export interface IYieldedToReversed<T, TFlow extends IYieldedFlow> {
  /**
   * Returns the items produced by the generator in reverse order
   * as a new array.
   *
   * The generator is fully consumed before the final array is returned.
   * @example
   * ```ts
   * Yielded.from([1,2,3])
   *   .toReversed() satisfies number[] // [3,2,1]
   * ```
   **/
  toReversed(): IResolverReturn<T[], TFlow>;
}

export function toReversedSync<T>(generator: IYieldedSyncGenerator<T>): T[] {
  const arr: T[] = [];
  for (const next of generator) {
    arr.push(next);
  }
  return arr.reverse();
}

export async function toReversedAsync<T>(
  generator: IYieldedAsyncGenerator<T>,
): Promise<T[]> {
  const arr: T[] = [];
  for await (const next of generator) {
    arr.push(next);
  }
  return arr.reverse();
}

export function toReversedParallel<T>(): IParallelResolverSubConfig<T, T[]> {
  const arr: T[] = [];
  return {
    name: "toReversed",
    onNext(value) {
      arr.push(value);
    },
    onDone(resolve) {
      resolve(arr.reverse());
    },
  };
}
