import type { INextYielded, IYieldedFlow } from "../../general/types.ts";
import type { IYieldedAsyncGenerator } from "../async/types.ts";
import type { IYieldedSignalHolder } from "../source.ts";
import { untilAbortedAsync } from "./utils/untilAborted.ts";
import type { IParallelGeneratorSubConfig } from "../parallel/types.ts";
import type { ICallbackReturn } from "../types.ts";

export interface IYieldedFilter<T, TFlow extends IYieldedFlow> {
  /**
   * See {@link https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Iterator/filter}
   *
   * Filters items produced by the generator using the provided predicate
   * and yields only the items that pass the predicate to the next operation.
   *
   * **Overloads:**
   *
   * @example
   * ```ts
   * // Type-narrowing predicate
   * Yielded.from([1, 2, 3, "A"])
   *   .filter((n): n is number => typeof n === "number")
   *   .toArray() satisfies number[] // [1, 2, 3]
   * ```
   * ```ts
   * // General predicate
   * Yielded.from([1, 2, 3])
   *   .filter(n => n % 2)
   *   .toArray() satisfies number[] // [1, 3]
   * ```
   */

  filter<TOut extends T>(
    predicate: (next: T, index: number) => next is TOut,
  ): INextYielded<TOut, TFlow>;
  filter(
    predicate: (next: T, index: number) => ICallbackReturn<unknown, TFlow>,
  ): INextYielded<T, TFlow>;
}

export function filterAsync<T, TOut extends T = T>(
  pipeline: IYieldedSignalHolder | undefined,
  generator: IYieldedAsyncGenerator<T>,
  predicate: (next: T, index: number) => next is TOut,
): IYieldedAsyncGenerator<TOut>;
export function filterAsync<T>(
  pipeline: IYieldedSignalHolder | undefined,
  generator: IYieldedAsyncGenerator<T>,
  predicate: (next: T, index: number) => unknown,
): IYieldedAsyncGenerator<T>;
export async function* filterAsync(
  pipeline: IYieldedSignalHolder | undefined,
  generator: IYieldedAsyncGenerator,
  predicate: (next: unknown, index: number) => unknown,
): IYieldedAsyncGenerator {
  let index = 0;
  for await (const next of untilAbortedAsync(generator, pipeline?.signal)) {
    if (await predicate(next, index++)) yield next;
  }
}

export function filterParallel<T, TOut extends T = T>(
  predicate: (next: T, index: number) => next is TOut,
): IParallelGeneratorSubConfig<TOut>;
export function filterParallel<T>(
  predicate: (next: T, index: number) => unknown,
): IParallelGeneratorSubConfig<T>;
export function filterParallel(
  predicate: (next: unknown, index: number) => unknown,
): IParallelGeneratorSubConfig<unknown, unknown> {
  let index = 0;
  return {
    name: "filter",
    async *onNext(next) {
      const match = await predicate(next, index++);
      if (!match) return;
      return yield next;
    },
  };
}
