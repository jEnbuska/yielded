import type {
  IMaybeAsync,
  INextYielded,
  IYieldedFlow,
} from "../../general/types.ts";
import type { IYieldedAsyncGenerator } from "../async/types.ts";
import type { IYieldedSignalHolder } from "../source.ts";
import { untilAbortedAsync } from "./utils/untilAborted.ts";
import type { IParallelGeneratorSubConfig } from "../parallel/types.ts";
import type { ICallbackReturn } from "../types.ts";

export interface IYieldedMap<T, TFlow extends IYieldedFlow> {
  /**
   * See {@link https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Iterator/map}
   *
   * Maps each item produced by the generator using the provided transform
   * function and yields the transformed item to the next operation.
   *
   * @example
   * ```ts
   * Yielded.from([1, 2, 3])
   *   .map(n => n * 2)
   *   .toArray() satisfies number[] // [2, 4, 6]
   * ```
   */
  map<TOut>(
    mapper: (next: T, index: number) => ICallbackReturn<TOut, TFlow>,
  ): INextYielded<TOut, TFlow>;
}
export async function* mapAsync<T, TOut>(
  pipeline: IYieldedSignalHolder | undefined,
  generator: IYieldedAsyncGenerator<T>,
  mapper: (next: T, index: number) => IMaybeAsync<TOut>,
): IYieldedAsyncGenerator<TOut> {
  let index = 0;
  for await (const next of untilAbortedAsync(generator, pipeline?.signal)) {
    yield mapper(next, index++);
  }
}

export function mapParallel<T, TOut>(
  mapper: (next: T, index: number) => IMaybeAsync<TOut>,
): IParallelGeneratorSubConfig<T, TOut> {
  let index = 0;
  return {
    name: "map",
    async *onNext(next) {
      return yield mapper(next, index++);
    },
  };
}
