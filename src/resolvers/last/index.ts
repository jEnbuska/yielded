import type { IYieldedFlow } from "../../flows/types.ts";
import type { IYieldedAsyncGenerator } from "../../flows/async/generatorTypes.ts";
import type { IYieldedSyncGenerator } from "../../flows/sync/generatorTypes.ts";
import { type IParallelResolverSubConfig } from "../../flows/parallel/ParallelGeneratorResolver.ts";
import type { IResolverReturn } from "../types.ts";

export interface IYieldedLast<T, TFlow extends IYieldedFlow> {
  /**
   * Returns the last item produced by the generator, like
   * `Array.prototype.at(-1)`.
   *
   * Iterates through all items in the generator and returns the final item.
   * The generator is fully consumed during this operation.
   *
   * If the generator produces no items, `defaultValue` is returned, or
   * `undefined` without one. It never throws on an empty source. The return
   * type is `T | undefined`, or `T | TDefault` with a `defaultValue`, so a
   * default that isn't `undefined` removes `undefined` from the type.
   *
   * In the `parallel` flow, the last item to **finish** is returned, which
   * isn't always the last one in the source.
   *
   * @example
   * ```ts
   * Yielded.from([1, 2, 3])
   *   .last() satisfies number | undefined // 3
   * ```
   * ```ts
   * Yielded.from<number>([])
   *   .last() satisfies number | undefined // undefined
   * ```
   * ```ts
   * Yielded.from<number>([])
   *   .last(0) satisfies number // 0
   * ```
   */
  last(): IResolverReturn<T | undefined, TFlow>;
  last<TDefault>(defaultValue: TDefault): IResolverReturn<T | TDefault, TFlow>;
}

export function lastSync<T, TDefault = undefined>(
  generator: IYieldedSyncGenerator<T>,
  defaultValue?: TDefault,
): T | TDefault | undefined {
  let last: T | TDefault | undefined = defaultValue;
  for (const next of generator) last = next;
  return last;
}

export async function lastAsync<T, TDefault = undefined>(
  generator: IYieldedAsyncGenerator<T>,
  defaultValue?: TDefault,
): Promise<T | TDefault | undefined> {
  let last: T | TDefault | undefined = defaultValue;
  for await (const next of generator) last = next;
  return last;
}

export function lastParallel<T, TDefault = undefined>(
  defaultValue?: TDefault,
): IParallelResolverSubConfig<T, T | TDefault | undefined> {
  let last: T | TDefault | undefined = defaultValue;
  return {
    name: "last",
    onNext(value) {
      last = value;
    },
    onDone(resolve) {
      resolve(last);
    },
  };
}
