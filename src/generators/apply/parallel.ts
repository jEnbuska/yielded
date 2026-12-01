import type { IParallelYielded } from "../../parallel/types.ts";
import type { IYieldedAsyncGenerator } from "../async/types.ts";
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
   */
  parallel(count: number): IParallelYielded<Awaited<T>>;
};

export function parallel<T>(
  generator: (IYieldedAsyncGenerator<T> | IYieldedSyncGenerator<T>) &
    Disposable,
  count: number,
): IYieldedParallelGenerator<Awaited<T>> {
  return ParallelGenerator.create<T, Awaited<T>>({
    name: "parallel",
    parallel: count,
    generator,
  });
}

export function parallelUpdate<T>(
  generator: IYieldedParallelGenerator<T> & Disposable,
  currentParallel: number,
  nextParallel: number,
): IYieldedParallelGenerator<Awaited<T>> {
  return ParallelGenerator.create<T, Awaited<T>>({
    name: "parallel",
    parallel: nextParallel,
    generator: parallelToAwaited(generator, currentParallel),
  });
}
