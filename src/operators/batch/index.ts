import type {
  IMaybeAsync,
  INextYielded,
  IYieldedFlow,
} from "../../general/types.ts";
import type { IYieldedAsyncGenerator } from "../../generators/async/types.ts";
import type { IYieldedSyncGenerator } from "../../generators/sync/types.ts";
import type { ICallbackReturn } from "../../generators/types.ts";

export interface IYieldedBatch<
  T,
  TFlow extends Exclude<IYieldedFlow, "parallel">,
> {
  /**
   * Groups items produced by the generator into batches according to the
   * provided predicate, then feeds each batch as an array to the next
   * operation in the pipeline.
   *
   * The first item starts the first batch without a call. For each item after
   * it, the predicate is called before the item joins the current batch. It
   * receives that batch (`acc`, without the item), the item (`next`) and the
   * item's `index` among all the items, and should return `true` to add
   * `next` to the batch, or `false` to feed the batch on and start a new one
   * with `next`. When the source ends, the open batch is fed on too, so a
   * batch is never empty.
   *
   * In the async flow the predicate may return a `Promise<boolean>`, which
   * is awaited before `next` joins a batch.
   *
   * It's in the sync and async flows. After `parallel(count)`, switch to the
   * async flow with `awaited()` first. Items then reach `batch` in the order
   * the parallel steps finish in, and `index` counts them in that order;
   * `parallel(1)` keeps the source's order.
   *
   * @example
   * ```ts
   * Yielded.from([1, 2, 3, 4, 5])
   *   .batch((acc) => acc.length < 2)
   *   .toArray() satisfies number[][]
   * // => [[1, 2], [3, 4], [5]]
   * ```
   * ```ts
   * Yielded.from([1, 2, 4, 5, 7])
   *   .batch((acc, next) => next === acc.at(-1)! + 1)
   *   .toArray() satisfies number[][]
   * // => [[1, 2], [4, 5], [7]]
   * ```
   */
  batch(
    predicate: (
      acc: T[],
      next: T,
      index: number,
    ) => ICallbackReturn<boolean, TFlow>,
  ): INextYielded<T[], TFlow>;
}

export function* batchSync<T>(
  generator: IYieldedSyncGenerator<T>,
  predicate: (acc: T[], next: T, index: number) => boolean,
): IYieldedSyncGenerator<T[]> {
  let index = 0;
  let acc: T[] = [];
  for (const next of generator) {
    if (acc.length && !predicate(acc, next, index)) {
      yield acc;
      acc = [];
    }
    acc.push(next);
    index++;
  }
  if (acc.length) yield acc;
}

export async function* batchAsync<T>(
  generator: AsyncIterable<T>,
  predicate: (acc: T[], next: T, index: number) => IMaybeAsync<boolean>,
): IYieldedAsyncGenerator<T[]> {
  let index = 0;
  let acc: T[] = [];
  for await (const next of generator) {
    if (acc.length && !(await predicate(acc, next, index))) {
      yield acc;
      acc = [];
    }
    acc.push(next);
    index++;
  }
  if (acc.length) yield acc;
}
