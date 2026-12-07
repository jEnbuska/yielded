import type { IYieldedOf, IYieldedFlow } from "../../flows/types.ts";
import type { IPipelineSignal } from "../../pipeline/PipelineSignal.ts";
import type { IParallelGeneratorSubConfig } from "../../flows/parallel/ParallelGenerator.ts";
import { closesInputAsync } from "../utils/closesInput.ts";

export interface IYieldedTake<T, TFlow extends IYieldedFlow> {
  /**
   * See {@link https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Iterator/take}
   *
   * Yields only the first `count` items produced by the generator to the
   * next operation in the pipeline, then stops the generator.
   *
   * Once `count` items have been yielded, the generator stops producing
   * further items. Downstream operations continue to receive the items
   * that were yielded.
   *
   * If `count` is greater than the number of items produced, all items
   * are yielded.
   *
   *
   * @example
   * ```ts
   * Yielded.from([1, 2, 3, 4, 5])
   *   .take(2)
   *   .toArray() satisfies number[] // [1, 2]
   * ```
   * ```ts
   * Yielded.from([1, 2])
   *   .take(5)
   *   .toArray() satisfies number[] // [1, 2]
   * ```
   * ```ts
   * Yielded.from([1, 2, 3, 4, 5])
   *   .take(0)
   *   .toArray() satisfies number[] // []
   * ```
   */
  take(count: number): IYieldedOf<T, TFlow>;
}

export const takeAsync = closesInputAsync(async function* <T>(
  generator: AsyncIterable<T>,
  count: number,
): AsyncGenerator<T, void, void> {
  if (count <= 0) return;
  for await (const next of generator) {
    yield next;
    if (!--count) return;
  }
});

/**
 * The parallel flow's `take`. `signal` is the `IPipelineSignal` of the steps
 * before it: once `take` has its `count`-th item, it aborts it, which stops
 * them and closes the source, before it passes the item on (#164). An error
 * from closing the source is the error the caller gets (#304). The steps
 * after it have a proxy of `signal`, which that abort leaves alone.
 */
export function takeParallel<T>(
  signal: IPipelineSignal,
  count: number,
): IParallelGeneratorSubConfig<T> {
  return {
    name: "take",
    async *onNext(next) {
      if (count <= 0) return;
      if (--count === 0) await signal.abort();
      yield next;
    },
  };
}
