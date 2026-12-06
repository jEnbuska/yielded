import type { IAsyncYielded } from "../../flows/async/types.ts";
import { ParallelGeneratorResolver } from "../../flows/parallel/ParallelGeneratorResolver.ts";
import { close } from "../../pipeline/PipelineRunner.ts";
import type { IYieldedAsyncGenerator } from "../../flows/async/generatorTypes.ts";
import type { IYieldedParallelGenerator } from "../../flows/parallel/generatorTypes.ts";

export interface IYieldedAwaited<T> {
  /**
   * Switches the pipeline to the async flow: each item, and each value a
   * later callback returns, is awaited, one item at a time, in the order the
   * items arrive. The resolvers return a `Promise`.
   *
   * After `parallel(count)`, the items arrive in the order the parallel steps
   * finished in, and `awaited()` keeps that order, not the source's.
   *
   * It takes no signal: the pipeline's signal is given to `Yielded.from`, and
   * covers the steps after `awaited()` too.
   *
   * @example
   * ```ts
   * await Yielded.from([1, 2, 3])
   *   .awaited()
   *   .map(async (n) => n * 2)
   *   .toArray(); // => [2, 4, 6]
   * ```
   *
   * @see {@link https://github.com/jEnbuska/yielded/blob/main/src/operators/awaited/README.md | awaited in the docs}
   */
  awaited(): IAsyncYielded<Awaited<T>>;
}

export async function* syncToAwaited<T>(
  generator: Iterable<T>,
): IYieldedAsyncGenerator<Awaited<T>> {
  for (const next of generator) {
    yield next;
  }
}

export async function* parallelToAwaited<T>(
  generator: IYieldedParallelGenerator<T>,
  parallelCount: number,
): IYieldedAsyncGenerator<Awaited<T>> {
  let done = false;
  let failed = false;
  let error: unknown;
  const buffer: T[] = [];
  let consumerResolvable = Promise.withResolvers<void>();
  const producerResolves: Array<() => void> = [];
  void ParallelGeneratorResolver.run<T, void>({
    name: "consume",
    generator,
    parallelCount,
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
  }).catch((reason: unknown) => {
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
    // Returned before the end: close what it reads, as a `for await` would,
    // and let go of the items waiting for this consumer.
    close(generator);
    for (const resolve of producerResolves.splice(0)) resolve();
  }
}
