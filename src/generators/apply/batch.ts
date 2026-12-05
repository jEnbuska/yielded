import type {
  IMaybeAsync,
  INextYielded,
  IYieldedFlow,
} from "../../general/types.ts";
import type { IYieldedAsyncGenerator } from "../async/types.ts";
import type { IYieldedSyncGenerator } from "../sync/types.ts";
import type { ICallbackReturn } from "../types.ts";

export interface IYieldedBatch<
  T,
  TFlow extends Exclude<IYieldedFlow, "parallel">,
> {
  /**
   * Groups items produced by the generator into batches according to the
   * provided predicate, then feeds each batch as an array to the next
   * operation in the pipeline.
   *
   * The predicate is called after each item is added to the current batch.
   * It receives that item (`latest`) and its `index` among all the items,
   * and should return `true` to continue adding items to the batch, or
   * `false` to close it, with the item in it, so that the next item starts a
   * new one. When the source ends, a batch that is still open is fed on too.
   *
   * In the async flow the predicate may return a `Promise<boolean>`, which
   * is awaited before the next item is added.
   *
   * It's in the sync and async flows. After `parallel(count)`, switch to the
   * async flow with `awaited()` first. Items then reach `batch` in the order
   * the parallel steps finish in, not the source's order; `parallel(1)` keeps
   * the source's order.
   *
   * The predicate used to get the batch so far: for batches that all close
   * by size, `acc => acc.length < n` is now
   * `(latest, index) => (index + 1) % n !== 0`.
   *
   * @example
   * ```ts
   * Yielded.from([1, 2, 3, 4, 5])
   *   .batch((latest, index) => (index + 1) % 3 !== 0)
   *   .toArray();
   * // => [[1, 2, 3], [4, 5]]
   *
   * Yielded.from([1, 2, 0, 3, 0])
   *   .batch((latest) => latest !== 0)
   *   .toArray();
   * // => [[1, 2, 0], [3, 0]]
   * ```
   */
  batch(
    predicate: (latest: T, index: number) => ICallbackReturn<boolean, TFlow>,
  ): INextYielded<T[], TFlow>;
}

export function* batchSync<T>(
  generator: IYieldedSyncGenerator<T>,
  predicate: (latest: T, index: number) => boolean,
): IYieldedSyncGenerator<T[]> {
  let index = 0;
  let acc: T[] = [];
  for (const next of generator) {
    acc.push(next);
    if (predicate(next, index++)) continue;
    yield acc;
    acc = [];
  }
  if (acc.length) yield acc;
}

export async function* batchAsync<T>(
  generator: AsyncIterable<T>,
  predicate: (latest: T, index: number) => IMaybeAsync<boolean>,
): IYieldedAsyncGenerator<T[]> {
  let index = 0;
  let acc: T[] = [];
  for await (const next of generator) {
    acc.push(next);
    if (await predicate(next, index++)) continue;
    yield acc;
    acc = [];
  }
  if (acc.length) yield acc;
}
