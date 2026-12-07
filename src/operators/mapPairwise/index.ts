import type { IYieldedSyncGenerator } from "../../flows/sync/types.ts";
import type {
  IMaybeAsync,
  IYieldedOf,
  IYieldedFlow,
  ICallbackResult,
} from "../../flows/types.ts";
import type { IYieldedAsyncGenerator } from "../../flows/async/types.ts";
import type { IParallelGeneratorSubConfig } from "../../flows/parallel/ParallelGenerator.ts";

export interface IYieldedMapPairwise<T, TFlow extends IYieldedFlow> {
  /**
   * Transforms each pair of consecutive items using the provided function
   * and yields the result for each adjacent pair.
   *
   * @example
   * ```ts
   * // pairs are (1,2) and (2,3)
   * Yielded.from([1, 2, 3])
   *   .mapPairwise((previous, next) => previous + next)
   *   .toArray() satisfies number[] // [3, 5]
   * ```
   * ```ts
   * // with no pairs (empty or single-item), nothing is emitted
   * Yielded.from([42])
   *   .mapPairwise((a, b) => a - b)
   *   .toArray() satisfies number[] // []
   * ```
   */
  mapPairwise<TOut>(
    mapper: (previous: T, next: T) => ICallbackResult<TOut, TFlow>,
  ): IYieldedOf<TOut, TFlow>;
}
/**
 * The native `map`, which calls `mapper` with the item before it, then
 * `drop(1)`, which skips the first item's result: it has no item before it
 * (#411).
 */
export function mapPairwiseSync<T, TOut>(
  generator: IYieldedSyncGenerator<T>,
  mapper: (previous: T, next: T) => TOut,
): IYieldedSyncGenerator<TOut> {
  let previous: T;
  return generator
    .map((next, index) => {
      const mapped = index === 0 ? undefined : mapper(previous, next);
      previous = next;
      return mapped as TOut;
    })
    .drop(1);
}

export async function* mapPairwiseAsync<T, TOut>(
  generator: AsyncIterable<T>,
  mapper: (previous: T, next: T) => IMaybeAsync<TOut>,
): IYieldedAsyncGenerator<TOut> {
  let previous: { value: T } | undefined = undefined;
  for await (const next of generator) {
    if (previous) {
      yield mapper(previous.value, next);
    }
    previous = { value: next };
  }
}

export function mapPairwiseParallel<T, TOut>(
  mapper: (previous: T, next: T) => IMaybeAsync<TOut>,
): IParallelGeneratorSubConfig<T, TOut> {
  let previous: { value: T } | undefined = undefined;
  return {
    name: "mapPairwise",
    async *onNext(next) {
      if (!previous) {
        previous = { value: next };
      } else {
        const currentPrevious = previous.value;
        previous = { value: next };
        return yield mapper(currentPrevious, next);
      }
    },
  };
}
