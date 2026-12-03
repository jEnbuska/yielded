import type { IAsyncYielded } from "../../async/types.ts";
import { ParallelGeneratorResolver } from "../../resolvers/parallel/ParallelGeneratorResolver.ts";
import { close } from "../../resolvers/ResolversDisposableParent.ts";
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
): IYieldedAsyncGenerator<Awaited<T>> {
  let done = false;
  const buffer: T[] = [];
  let consumerResolvable = Promise.withResolvers<void>();
  const producerResolves: Array<() => void> = [];
  void ParallelGeneratorResolver.run<T, void>({
    name: "consume",
    generator,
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

  try {
    while (true) {
      while (buffer.length) {
        yield buffer.shift()!;
        producerResolves.shift()?.();
      }
      if (done) return;
      await consumerResolvable.promise;
      consumerResolvable = Promise.withResolvers<void>();
    }
  } finally {
    // Returned before the end: close what it reads, as a `for await` would,
    // and let go of the items waiting for this consumer.
    close(generator);
    for (const resolve of producerResolves.splice(0)) resolve();
  }
}
