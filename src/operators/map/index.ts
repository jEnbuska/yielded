import type {
  IMaybeAsync,
  IYieldedOf,
  IYieldedFlow,
  ICallbackResult,
} from "../../flows/types.ts";
import type { IParallelGeneratorSubConfig } from "../../flows/parallel/ParallelGenerator.ts";
import { closesInputAsync } from "../utils/closesInput.ts";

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
    mapper: (next: T, index: number) => ICallbackResult<TOut, TFlow>,
  ): IYieldedOf<TOut, TFlow>;
}
export const mapAsync = closesInputAsync(async function* <T, TOut>(
  generator: AsyncIterable<T>,
  mapper: (next: T, index: number) => IMaybeAsync<TOut>,
): AsyncGenerator<TOut, void, void> {
  let index = 0;
  for await (const next of generator) {
    yield mapper(next, index++);
  }
});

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
