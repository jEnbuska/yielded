import type { IYieldedFlow } from "../../flows/types.ts";
import type { IYieldedAsyncGenerator } from "../../flows/async/types.ts";
import type { IYieldedSyncGenerator } from "../../flows/sync/types.ts";
import { type IParallelResolverSubConfig } from "../../flows/parallel/ParallelGeneratorResolver.ts";
import type { IResolverResult } from "../types.ts";
import { lastItems } from "../utils/lastItems.ts";

export interface IYieldedToLast<T, TFlow extends IYieldedFlow> {
  /**
   * Returns the last `count` items as a new array, oldest first, or all of
   * them if there are fewer. It reads the whole source, and holds up to
   * `count` items while it does.
   *
   * `toLast(0)` returns `[]` without reading the source. `count` is
   * converted like `take`'s: a negative count or `NaN` throws a
   * `RangeError` when it's called, and `Infinity` keeps every item.
   *
   * In the `parallel` flow, the items are the last `count` to **finish**,
   * in the order they finished.
   *
   * To carry on after it, start a new pipeline from its result:
   * `Yielded.from(await pipeline.toLast(10))`.
   *
   * @example
   * ```ts
   * Yielded.from([1, 2, 3, 4, 5]).toLast(2) satisfies number[];
   * // => [4, 5]
   * ```
   * @see {@link https://github.com/jEnbuska/yielded/blob/main/src/resolvers/toLast/README.md | toLast in the docs}
   */
  toLast(count: number): IResolverResult<T[], TFlow>;
}

export function toLastSync<T>(
  generator: IYieldedSyncGenerator<T>,
  count: number,
): T[] {
  // Reading nothing, it closes its input, as the native `take(0)` does.
  if (count <= 0) {
    generator.return?.();
    return [];
  }
  const last = lastItems<T>(count);
  for (const next of generator) last.push(next);
  return last.toArray();
}

export async function toLastAsync<T>(
  generator: IYieldedAsyncGenerator<T>,
  count: number,
): Promise<T[]> {
  if (count <= 0) return [];
  const last = lastItems<T>(count);
  for await (const next of generator) last.push(next);
  return last.toArray();
}

/**
 * The parallel flow's `toLast`. It reads the source whatever `count` is:
 * `ParallelYieldedResolver` doesn't run it for a `count` of `0`.
 */
export function toLastParallel<T>(
  count: number,
): IParallelResolverSubConfig<T, T[]> {
  const last = lastItems<T>(count);
  return {
    name: "toLast",
    onNext(value) {
      last.push(value);
    },
    onDone(resolve) {
      resolve(last.toArray());
    },
  };
}
