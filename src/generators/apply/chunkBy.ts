import type {
  IMaybeAsync,
  INextYielded,
  IYieldedFlow,
} from "../../general/types.ts";
import type { IYieldedAsyncGenerator } from "../async/types.ts";
import type { IYieldedSignalHolder } from "../source.ts";
import { untilAbortedAsync } from "./utils/untilAborted.ts";
import type { IParallelGeneratorSubConfig } from "../parallel/types.ts";
import type { IYieldedSyncGenerator } from "../sync/types.ts";
import type { ICallbackReturn } from "../types.ts";

export interface IYieldedChunkBy<T, TFlow extends IYieldedFlow> {
  /**
   * Groups the items by the key that `fn` returns for them, and yields each
   * group as an array to the next operation in the pipeline.
   *
   * All items with the same key end up in the same group, whether or not they
   * are next to each other in the source. Keys are compared like `Map` keys,
   * so two objects are the same key only if they are the same object.
   *
   * In every flow, `chunkBy` **buffers the whole source**: no group is yielded
   * until the source has ended, so none is ever yielded for an infinite
   * source. The groups are then yielded in the order their keys were first
   * seen.
   *
   * - **sync** and **async**: the groups, and the items within each group, are
   *   in source order.
   * - **parallel**: an item is seen once it and its key have resolved, so the
   *   groups, and the items within each group, are in that order, which can
   *   differ from source order.
   *
   * @example
   * ```ts
   * Yielded.from([1, 1, 2, 2, 1])
   *   .chunkBy(n => n)
   *   .toArray() satisfies number[][] // [[1, 1, 1], [2, 2]]
   * ```
   * ```ts
   * Yielded.from(['apple', 'banana', 'apricot', 'blueberry'])
   *   .chunkBy(fruit => fruit[0])
   *   .toArray() satisfies string[][] // [['apple', 'apricot'], ['banana', 'blueberry']]
   * ```
   * ```ts
   * await Yielded.from([300, 100, 200])
   *   .parallel(3)
   *   .map(ms => new Promise<number>(resolve => setTimeout(resolve, ms, ms)))
   *   .chunkBy(ms => ms > 150)
   *   .toArray() satisfies number[][] // [[100], [200, 300]]
   * ```
   */
  chunkBy<TIdentifier>(
    fn: (next: T) => ICallbackReturn<TIdentifier, TFlow>,
  ): INextYielded<T[], TFlow>;
}

export function* chunkBySync<T, TIdentifier = any>(
  generator: IYieldedSyncGenerator<T>,
  keySelector: (next: T) => TIdentifier,
): IYieldedSyncGenerator<T[]> {
  const acc: T[][] = [];
  const indexMap = new Map<TIdentifier, number>();
  for (const next of generator) {
    const key = keySelector(next);
    if (!indexMap.has(key)) {
      indexMap.set(key, acc.length);
      acc.push([]);
    }
    const index = indexMap.get(key)!;
    acc[index]!.push(next);
  }
  yield* acc;
}

export async function* chunkByAsync<T, TIdentifier = any>(
  pipeline: IYieldedSignalHolder | undefined,
  generator: IYieldedAsyncGenerator<T>,
  keySelector: (next: T) => IMaybeAsync<TIdentifier>,
): IYieldedAsyncGenerator<T[]> {
  const acc: T[][] = [];
  const indexMap = new Map<TIdentifier, number>();
  for await (const next of untilAbortedAsync(generator, pipeline?.signal)) {
    // Start waiting for the next one even though resolving the key might take a while
    const key = await keySelector(next);
    if (!indexMap.has(key)) {
      indexMap.set(key, acc.length);
      acc.push([]);
    }
    const index = indexMap.get(key)!;
    acc[index]!.push(next);
  }
  yield* acc;
}

export function chunkByParallel<T, TIdentifier = any>(
  keySelector: (next: T) => IMaybeAsync<TIdentifier>,
): IParallelGeneratorSubConfig<T, T[]> {
  const acc: T[][] = [];
  const indexMap = new Map<TIdentifier, number>();
  async function stash(next: T) {
    const key = await keySelector(next);
    if (!indexMap.has(key)) {
      indexMap.set(key, acc.length);
      acc.push([]);
    }
    const index = indexMap.get(key)!;
    acc[index]!.push(next);
  }
  return {
    name: "chunkBy",
    async *onNext(next) {
      await stash(next);
    },
    async *onDone() {
      if (acc.length) return yield* acc;
    },
  };
}
