import type { IAsyncYielded } from "../../async/types.ts";
import type { IYieldedSignalOptions } from "../../general/types.ts";
import { ParallelGeneratorResolver } from "../../resolvers/parallel/ParallelGeneratorResolver.ts";
import { close } from "../../resolvers/ResolversDisposableParent.ts";
import type { IYieldedAsyncGenerator } from "../async/types.ts";
import type { IYieldedSignalHolder } from "../source.ts";
import type { IYieldedParallelGenerator } from "../parallel/types.ts";
import type { IYieldedSyncGenerator } from "../sync/types.ts";
import { untilAborted } from "./utils/untilAborted.ts";

export interface IYieldedAwaited<T> {
  /**
   * Converts a sequence of possibly asynchronous items into a fully asynchronous
   * generator. All items yielded by the upstream generator are awaited before
   * being passed to the next operation.
   *
   * This ensures that downstream operations always receive resolved values in the same order,
   * allowing you to safely work with Promises in a chain of generator operations.
   *
   * `options.signal` is an `AbortSignal` for the whole pipeline: the steps
   * before `awaited()`, the source included, and every step after it. If it
   * aborts before the resolver settles, the resolver rejects with the signal's
   * `reason` right away, as `fetch` does (an `AbortError` `DOMException`,
   * unless `abort(reason)` was given one), and every step of the pipeline is
   * closed, the source included (its `finally` blocks run). The source reads
   * nothing more, also when a sync callback before `awaited()` is the one that
   * aborts. A signal that is already aborted when the resolver starts rejects
   * before anything is read. Iterating with `for await` throws the same way.
   * Once the resolver settles, the pipeline no longer listens to the signal. No
   * callback starts after the abort: one already running isn't stopped, but its
   * result goes no further. The signal isn't passed to the callbacks, except to
   * `lift`'s middleware, as its second argument.
   *
   * A pipeline has one signal: if it already has one, from `Yielded.from`, an
   * earlier `awaited()` or a `parallel()`, passing another, even the same
   * one, throws a `TypeError`. `{ signal: undefined }` gives no signal.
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
   * ```ts
   * const controller = new AbortController();
   * const done = Yielded.from(urls)
   *  .awaited({ signal: controller.signal })
   *  .map(async (url) => (await fetch(url)).json())
   *  .toArray();
   * controller.abort(); // done rejects with controller.signal.reason
   * ```
   */
  awaited(options?: IYieldedSignalOptions): IAsyncYielded<Awaited<T>>;
}

export async function* syncToAwaited<T>(
  pipeline: IYieldedSignalHolder | undefined,
  generator: IYieldedSyncGenerator<T>,
): IYieldedAsyncGenerator<Awaited<T>> {
  // Pulled again after the abort, as by the next() calls a parallel(n) after
  // it queued: close the sync steps instead of running them again. The signal
  // is read when it runs: a parallel() after it may give it.
  for (const next of untilAborted(generator, pipeline?.signal)) {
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
