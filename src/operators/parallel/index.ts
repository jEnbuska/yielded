import { throttle } from "../../utils/parallel.ts";
import type { IParallelYielded } from "../../flows/parallel/types.ts";
import type { IYieldedAsyncGenerator } from "../../flows/async/generatorTypes.ts";
import type { PipelineSignal } from "../../pipeline/PipelineSignal.ts";
import { ParallelGenerator } from "../../flows/parallel/ParallelGenerator.ts";
import type { IYieldedParallelGenerator } from "../../flows/parallel/generatorTypes.ts";
import type { IYieldedSyncGenerator } from "../../flows/sync/generatorTypes.ts";
import { parallelToAwaited } from "../awaited/index.ts";

export type IYieldedParallel<T> = {
  /**
   * Switches the pipeline to the parallel flow: up to `count` items, an
   * integer from 1 to 50, run at once through the steps after it, up to the
   * next `awaited()` or `parallel(m)`. The resolvers return a `Promise`.
   *
   * Items come out in the order they finish in, not the source's, and the
   * source is read up to `count` items ahead, so stopping early may leave up
   * to `count` items read and started. Use it for independent async work,
   * such as requests: for sync callbacks it only adds overhead.
   *
   * It takes no signal: the pipeline's signal is given to `Yielded.from`,
   * and when it aborts, the resolver rejects with its `reason` right away.
   *
   * @example
   * ```ts
   * await Yielded.from([300, 100, 200])
   *   .parallel(3)
   *   .map((ms) => sleep(ms).then(() => ms))
   *   .toArray(); // => [100, 200, 300]
   * ```
   *
   * @see {@link https://github.com/jEnbuska/yielded/blob/main/src/operators/parallel/README.md | parallel in the docs}
   */
  parallel(parallelCount: number): IParallelYielded<Awaited<T>>;
};

export function parallel<T>(
  generator: IYieldedAsyncGenerator<T> | IYieldedSyncGenerator<T>,
  signal: PipelineSignal,
  parallelCount: number,
): IYieldedParallelGenerator<Awaited<T>> {
  return ParallelGenerator.create<T, Awaited<T>>({
    name: "parallel",
    parallelCount,
    generator,
    signal,
  });
}

/**
 * `parallel`, for the async flow, which reads one item at a time. The
 * parallel step asks for up to `parallelCount` items at once, so each read waits here
 * until the one before it settled. The source checks the signal when its read
 * starts, so no read starts after the abort: an async generator source would
 * otherwise queue the reads itself, where the signal can't stop them.
 */
export function parallelAsync<T>(
  generator: IYieldedAsyncGenerator<T>,
  signal: PipelineSignal,
  parallelCount: number,
): IYieldedParallelGenerator<Awaited<T>> {
  return parallel(oneReadAtATime(generator), signal, parallelCount);
}

/** `generator`, with its reads made one at a time. */
function oneReadAtATime<T>(
  generator: IYieldedAsyncGenerator<T>,
): IYieldedAsyncGenerator<T> {
  return {
    next: throttle(1, () => generator.next()),
    return: (value) => generator.return(value),
    throw: (error) => generator.throw(error),
    [Symbol.asyncIterator]() {
      return this;
    },
    [Symbol.asyncDispose]: () => generator[Symbol.asyncDispose](),
  };
}

export function parallelUpdate<T>(
  generator: IYieldedParallelGenerator<T>,
  signal: PipelineSignal,
  parallelCount: number,
  nextParallelCount: number,
): IYieldedParallelGenerator<Awaited<T>> {
  return ParallelGenerator.create<T, Awaited<T>>({
    name: "parallel",
    parallelCount: nextParallelCount,
    generator: parallelToAwaited(generator, parallelCount),
    signal,
  });
}
