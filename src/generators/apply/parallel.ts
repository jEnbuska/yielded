import type { IYieldedSignalOptions } from "../../general/types.ts";
import { throttle } from "../../general/utils/parallel.ts";
import type { IParallelYielded } from "../../parallel/types.ts";
import type { IYieldedAsyncGenerator } from "../async/types.ts";
import type { IYieldedSignalHolder } from "../source.ts";
import { ParallelGenerator } from "../parallel/ParallelGenerator.ts";
import type { IYieldedParallelGenerator } from "../parallel/types.ts";
import type { IYieldedSyncGenerator } from "../sync/types.ts";
import { parallelToAwaited } from "./awaited.ts";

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
   * `options.signal` is an `AbortSignal` for the whole pipeline, the steps
   * before `parallel(count)` included: when it aborts, the resolver rejects
   * with its `reason` right away, and every step is closed, the source
   * included. A pipeline has one signal at most.
   *
   * @example
   * ```ts
   * await Yielded.from([300, 100, 200])
   *   .parallel(3)
   *   .map((ms) => sleep(ms).then(() => ms))
   *   .toArray(); // => [100, 200, 300]
   * ```
   *
   * @see {@link https://github.com/jEnbuska/yielded/blob/main/docs/operators/parallel.md | parallel in the docs}
   */
  parallel(
    count: number,
    options?: IYieldedSignalOptions,
  ): IParallelYielded<Awaited<T>>;
};

export function parallel<T>(
  generator: IYieldedAsyncGenerator<T> | IYieldedSyncGenerator<T>,
  count: number,
  pipeline: IYieldedSignalHolder | undefined,
): IYieldedParallelGenerator<Awaited<T>> {
  return ParallelGenerator.create<T, Awaited<T>>({
    name: "parallel",
    parallel: count,
    generator,
    pipeline,
  });
}

/**
 * `parallel`, for the async flow, which reads one item at a time. The
 * parallel step asks for up to `count` items at once, so each read waits here
 * until the one before it settled. The source checks the signal when its read
 * starts, so no read starts after the abort: an async generator source would
 * otherwise queue the reads itself, where the signal can't stop them.
 */
export function parallelAsync<T>(
  generator: IYieldedAsyncGenerator<T>,
  count: number,
  pipeline: IYieldedSignalHolder | undefined,
): IYieldedParallelGenerator<Awaited<T>> {
  // A read can still be under way when a step after this one rejects: the
  // steps before it check whether the pipeline has stopped once it ends.
  pipeline?.pipelineStop.readsAhead();
  return parallel(oneReadAtATime(generator), count, pipeline);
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
  currentParallel: number,
  nextParallel: number,
  pipeline: IYieldedSignalHolder | undefined,
): IYieldedParallelGenerator<Awaited<T>> {
  return ParallelGenerator.create<T, Awaited<T>>({
    name: "parallel",
    parallel: nextParallel,
    generator: parallelToAwaited(generator, currentParallel),
    pipeline,
  });
}
