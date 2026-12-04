import type {
  IMaybeAsync,
  INextYielded,
  IYieldedFlow,
} from "../../general/types.ts";
import type { IYieldedAsyncGenerator } from "../async/types.ts";
import type { IParallelGeneratorSubConfig } from "../parallel/types.ts";
import type { IYieldedSyncGenerator } from "../sync/types.ts";
import type { ICallbackReturn } from "../types.ts";

export interface IYieldedTakeWhile<T, TFlow extends IYieldedFlow> {
  /**
   * Yields items produced by the generator **while the predicate returns `true`**
   * to the next operation in the pipeline.
   *
   * Once the predicate returns `false` for the first time, the generator
   * **stops producing further items** and all upstream work halts. Any items
   * already yielded continue downstream.
   *
   * In the parallel flow, items reach `takeWhile` in the order the steps
   * before it finish in (right after `parallel(count)` on a source, that's
   * the source order). With a sync predicate, every item before the first
   * `false` is yielded and none after it. Up to `count` items may already
   * have been read when the first `false` comes; they're dropped without
   * calling the predicate.
   *
   * **In the parallel flow, an async predicate can give unexpected
   * results.** Several predicates run at once, and `takeWhile` follows the
   * order they finish in: once one returns `false`, nothing more is yielded.
   * An item whose predicate returns `true` after that is dropped, even if it
   * came earlier in the source, so the result can change from run to run.
   * For a predictable result, use a sync predicate, or
   * `awaited().takeWhile(...)` to check the items one at a time, in the
   * order they arrive.
   *
   * Once the predicate returns `false`, the source and the steps before
   * `takeWhile` are closed right away, without waiting for the predicates
   * still running. An error thrown after that, by one of those predicates
   * or by a callback before `takeWhile`, is ignored. An error thrown before
   * the first `false` rejects the pipeline as usual.
   *
   * @example
   * ```ts
   * Yielded.from([1, 2, 3, 4])
   *   .takeWhile(n => n < 3)
   *   .toArray() satisfies number[] // [1, 2]
   * ```
   * ```ts
   * Yielded.from([1, 2, 3, 4])
   *   .takeWhile(n => n < 0)
   *   .toArray() satisfies number[] // []
   * ```
   * ```ts
   * Yielded.from([1, 2, 5, 3])
   *   .parallel(3)
   *   .takeWhile(n => n < 4)
   *   .toArray() // Promise<[1, 2]>
   * ```
   * ```ts
   * // An async predicate in the parallel flow: 5's finishes first, with
   * // false, so 1 and 2 are dropped too
   * Yielded.from([1, 2, 5])
   *   .parallel(3)
   *   .takeWhile(async n => {
   *     await sleep(100 / n);
   *     return n < 3;
   *   })
   *   .toArray() // Promise<[]>
   * ```
   */
  takeWhile(
    fn: (next: T) => ICallbackReturn<boolean, TFlow>,
  ): INextYielded<T, TFlow>;
}

export function* takeWhileSync<T>(
  generator: IYieldedSyncGenerator<T>,
  predicate: (next: T) => boolean,
): IYieldedSyncGenerator<T> {
  for (const next of generator) {
    if (!predicate(next)) return;
    yield next;
  }
}

export async function* takeWhileAsync<T>(
  generator: AsyncIterable<T>,
  predicate: (next: T) => IMaybeAsync<boolean>,
): IYieldedAsyncGenerator<T> {
  for await (const next of generator) {
    if (!(await predicate(next))) return;
    yield next;
  }
}

export function takeWhileParallel<T>(
  predicate: (next: T) => IMaybeAsync<boolean>,
): IParallelGeneratorSubConfig<T> {
  // Several predicates can be in flight at once. Once one of them returns
  // false, the items whose predicates settle later are dropped too, and so
  // are their errors: the pipeline has already ended.
  let stopped = false;
  return {
    name: "takeWhile",
    async *onNext(next) {
      if (stopped) return "STOP";
      let keep: boolean;
      try {
        // A sync predicate is decided right away, so a false stops the items
        // read ahead before their predicate is called.
        const result = predicate(next);
        keep = result instanceof Promise ? await result : result;
      } catch (error) {
        if (stopped) return "STOP";
        throw error;
      }
      if (keep && !stopped) return yield next;
      stopped = true;
      return "STOP";
    },
  };
}
