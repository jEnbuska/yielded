import type { IYieldedFlow } from "../../flows/types.ts";
import type { IYieldedAsyncGenerator } from "../../flows/async/generatorTypes.ts";
import { type IParallelResolverSubConfig } from "../../flows/parallel/ParallelGeneratorResolver.ts";
import type { IResolverReturn } from "../types.ts";

export interface IYieldedForEach<T, TFlow extends IYieldedFlow> {
  /**
   * See {@link https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Iterator/forEach}   *
   *
   * Invokes the provided callback for each item produced by the generator.
   *
   * Iterates through all items, calling `cb` with the current item and its
   * index. As with the native `Iterator.prototype.forEach`, the callback
   * returns nothing and anything it returns is ignored: in the async and
   * parallel flows a returned Promise is not awaited, and its rejection is
   * not caught. A callback that throws stops the iteration: `forEach` throws
   * (sync flow) or rejects (async and parallel flows) with its error and
   * closes the source. To await async work for each item and reject with
   * its error, use `map` in an async or parallel pipeline, followed by
   * `consume`.
   *
   * Unless the callback throws, the generator is fully consumed.
   *
   * @example
   * ```ts
   * Yielded.from([1,2,3])
   *   .forEach((n, i) => {
   *     console.log(i, n);
   *   })
   * // Logs:
   * // 0 1
   * // 1 2
   * // 2 3
   * ```
   */
  forEach(cb: (next: T, index: number) => void): IResolverReturn<void, TFlow>;
}

export async function forEachAsync<T>(
  generator: IYieldedAsyncGenerator<T>,
  callback: (next: T, index: number) => void,
): Promise<void> {
  let index = 0;
  for await (const next of generator) callback(next, index++);
}

export function forEachParallel<T>(
  callback: (next: T, index: number) => void,
): IParallelResolverSubConfig<T, void> {
  let index = 0;
  return {
    name: "forEach",
    onNext(value) {
      callback(value, index++);
    },
    onDone(resolve) {
      resolve(undefined);
    },
  };
}
