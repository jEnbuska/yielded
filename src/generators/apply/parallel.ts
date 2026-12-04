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
   * Runs up to `count` items concurrently through the operations that follow it.
   * NOTE. Parallelization adds some overhead and only truly benefits operations that involve independent asynchronous work,
   *
   * The execution and the order of the items are not guaranteed to be the same as the original input order. Instead, items are yielded in the order they complete.
   *
   * By default, items are processed sequentially (one at a time).
   * Every operation after `parallel(count)`, up to the next `awaited()` or
   * `parallel(m)`, shares the same `count` slots: at most `count` items are
   * in flight through that part of the pipeline at once.
   *
   * This setting does not change earlier operations in the pipeline:
   * an `awaited()` before `parallel(count)` still awaits its items one
   * at a time, in order.
   *
   * As soon as one item completes, the next pending item
   * is started, keeping at most `count` items in flight.
   *
   * Results are yielded in **order of completion**, not in the
   * original input order.
   *
   * This is useful for increasing throughput when performing
   * independent asynchronous work such as network requests,
   * timers, or I/O.
   *
   * @example
   * ```ts
   * Yielded.from([550, 450, 300, 10, 100])
   *  .parallel(3)
   *  .map((m) => sleep(m).then(() => m))
   *  .toArray() // Promise<[300, 10, 100, 450, 550]>
   * ```
   *
   * `options.signal` is an `AbortSignal` for the whole pipeline: the steps
   * before `parallel(count)`, the source included, and every step after it. If
   * it aborts before the resolver settles, the resolver rejects with the
   * signal's `reason` right away, without waiting for the items in flight, as
   * `fetch` does (an `AbortError` `DOMException`, unless `abort(reason)` was
   * given one), and every step of the pipeline is closed, the source included
   * (its `finally` blocks run). The source reads nothing more, also when a sync
   * callback before `parallel(count)` is the one that aborts. A signal that is
   * already aborted when the resolver starts rejects before anything is read.
   * Iterating with `for await` throws the same way. Once the resolver settles,
   * the pipeline no longer listens to the signal. No callback starts after the
   * abort: one already running isn't stopped, but its result goes no further.
   * The signal isn't passed to the callbacks, except to `lift`'s middleware, as
   * its second argument.
   *
   * A pipeline has one signal: if it already has one, from `Yielded.from`,
   * `awaited()` or an earlier `parallel()`, passing another, even the same
   * one, throws a `TypeError`. `{ signal: undefined }` gives no signal.
   *
   * @example
   * ```ts
   * const controller = new AbortController();
   * const done = Yielded.from(urls)
   *  .parallel(5, { signal: controller.signal })
   *  .map(async (url) => (await fetch(url)).json())
   *  .toArray();
   * controller.abort(); // done rejects with controller.signal.reason
   * ```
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
