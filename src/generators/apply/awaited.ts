import type { IAsyncYielded } from "../../async/types.ts";
import { ParallelGeneratorResolver } from "../../resolvers/parallel/ParallelGeneratorResolver.ts";
import type { IYieldedAsyncGenerator } from "../async/types.ts";
import type { IYieldedParallelGenerator } from "../parallel/types.ts";
import type { IYieldedSyncGenerator } from "../sync/types.ts";

export interface IYieldedAwaited<T> {
  /**
   * Converts a sequence of possibly asynchronous items into a fully asynchronous
   * generator. All items yielded by the upstream generator are awaited before
   * being passed to the next operation.
   *
   * This ensures that downstream operations always receive resolved values in the same order,
   * allowing you to safely work with Promises in a chain of generator operations.
   *
   * @example
   * ```ts
   * Yielded.from([1,2,3])
   *  .map(n => Promise.resolve(n))
   *  .awaited()
   *  .map(n => n * 2)
   *  .toArray() satisfies Promise<number[]> // Promise<[2,4,6]>
   * ```
   * ```ts
   * // After parallel(n), items arrive in the order they complete
   * Yielded.from([100, 200, 50, 10])
   *  .parallel(4)
   *  .map(n => sleep(n).then(() => n))
   *  .awaited()
   *  .toArray() satisfies Promise<number[]> // Promise<[10, 50, 100, 200]>
   * ```
   */
  awaited(): IAsyncYielded<Awaited<T>>;
}

export async function* syncToAwaited<T>(
  generator: IYieldedSyncGenerator<T>,
): IYieldedAsyncGenerator<Awaited<T>> {
  for (const next of generator) {
    yield next;
  }
}

export async function* parallelToAwaited<T>(
  generator: IYieldedParallelGenerator<T>,
  parallel: number,
  signal?: AbortSignal,
): IYieldedAsyncGenerator<Awaited<T>> {
  let done = false;
  let failed = false;
  let error: unknown;
  const buffer: T[] = [];
  let consumerResolvable = Promise.withResolvers<void>();
  const producerResolves: Array<() => void> = [];
  const run = ParallelGeneratorResolver.run<T, void>({
    name: "consume",
    generator,
    signal,
    parallel,
    async onNext(value) {
      buffer.push(value);
      consumerResolvable.resolve();
      const { resolve, promise } = Promise.withResolvers<void>();
      producerResolves.push(resolve);
      await promise;
    },
    onDone(resolve) {
      consumerResolvable.resolve();
      resolve();
      done = true;
    },
  });
  run.catch((reason: unknown) => {
    failed = true;
    error = reason;
    consumerResolvable.resolve();
  });

  try {
    while (true) {
      while (buffer.length) {
        yield buffer.shift()!;
        producerResolves.shift()?.();
      }
      if (failed) throw error;
      if (done) return;
      await consumerResolvable.promise;
      consumerResolvable = Promise.withResolvers<void>();
    }
  } finally {
    run[Symbol.dispose](); // the reader left: start no further read
    for (const resolve of producerResolves.splice(0)) resolve(); // let go of the items waiting for the reader
    await generator.return(); // closes the source, as the parallel resolvers do when they stop early
  }
}
