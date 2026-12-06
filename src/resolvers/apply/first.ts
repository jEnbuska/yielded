import type { IYieldedFlow } from "../../general/types.ts";
import type { PipeSignal } from "../../generators/source.ts";
import type { IYieldedAsyncGenerator } from "../../generators/async/types.ts";
import type { IYieldedSyncGenerator } from "../../generators/sync/types.ts";
import { type IParallelResolverSubConfig } from "../parallel/ParallelGeneratorResolver.ts";
import type { IResolverReturn } from "../types.ts";

export interface IYieldedFirst<T, TFlow extends IYieldedFlow> {
  /**
   * Returns the first item produced by the generator, like
   * `Array.prototype.at(0)`.
   *
   * Iteration stops as soon as the first item is produced, so the generator
   * is **not fully consumed**, and the source is closed.
   *
   * If the generator produces no items, `defaultValue` is returned, or
   * `undefined` without one. It never throws on an empty source. The return
   * type is `T | undefined`, or `T | TDefault` with a `defaultValue`, so a
   * default that isn't `undefined` removes `undefined` from the type.
   *
   * In the `parallel` flow, the first item to **finish** is returned, which
   * isn't always the first one in the source.
   *
   * @example
   * ```ts
   * Yielded.from([1, 2, 3])
   *   .first() satisfies number | undefined // 1
   * ```
   * ```ts
   * Yielded.from<number>([])
   *   .first() satisfies number | undefined // undefined
   * ```
   * ```ts
   * Yielded.from<number>([])
   *   .first(0) satisfies number // 0
   * ```
   */
  first(): IResolverReturn<T | undefined, TFlow>;
  first<TDefault>(defaultValue: TDefault): IResolverReturn<T | TDefault, TFlow>;
}

export function firstSync<T, TDefault = undefined>(
  generator: IYieldedSyncGenerator<T>,
  defaultValue?: TDefault,
): T | TDefault | undefined {
  const next = generator.next();
  if (next.done) return defaultValue;
  // Stopping after one item: close the source, like the native helpers do.
  generator.return?.();
  return next.value;
}

export async function firstAsync<T, TDefault = undefined>(
  generator: IYieldedAsyncGenerator<T>,
  defaultValue?: TDefault,
): Promise<T | TDefault | undefined> {
  const next = await generator.next();
  if (next.done) return defaultValue;
  // Stopping after one item: close the source, like the native helpers do.
  await generator.return?.();
  return next.value;
}

export function firstParallel<T, TDefault = undefined>(
  signal: PipeSignal | undefined,
  defaultValue?: TDefault,
): IParallelResolverSubConfig<T, T | TDefault | undefined> {
  return {
    name: "first",
    async onNext(value, resolve) {
      // Only the first item stops the pipeline: one after the abort is dropped.
      if (signal?.aborted) return;
      await signal?.abort();
      resolve(value);
    },
    onDone(resolve) {
      resolve(defaultValue);
    },
  };
}
