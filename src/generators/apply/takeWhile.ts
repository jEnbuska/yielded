import type {
  IMaybeAsync,
  INextYielded,
  IYieldedFlow,
} from "../../general/types.ts";
import type { IYieldedAsyncGenerator } from "../async/types.ts";
import type { IParallelGeneratorSubConfig } from "../parallel/types.ts";
import type { IYieldedSyncGenerator } from "../sync/types.ts";
import type { ICallbackReturn } from "../types.ts";
import type { IYieldedSource } from "../step.ts";

export interface IYieldedTakeWhile<T, TFlow extends IYieldedFlow> {
  /**
   * Yields items while `predicate` returns `true`. At the first `false`, that
   * item and every one after it are dropped, and the source is closed.
   *
   * In the parallel flow, items reach `takeWhile` in the order the steps
   * before it finish in, and an async predicate follows the order its calls
   * finish in, so the result can change from run to run. For a predictable
   * result, use a sync predicate or `awaited()` before `takeWhile`.
   *
   * @example
   * ```ts
   * Yielded.from([1, 2, 3, 4, 1])
   *   .takeWhile((n) => n < 3)
   *   .toArray(); // => [1, 2]
   *
   * await Yielded.from([1, 2, 5, 3])
   *   .parallel(3)
   *   .takeWhile((n) => n < 4)
   *   .toArray(); // => [1, 2]
   * ```
   *
   * @see {@link https://github.com/jEnbuska/yielded/blob/main/docs/operators/takeWhile.md | takeWhile in the docs}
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
  generator: IYieldedSource<true, T>,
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
  return {
    name: "takeWhile",
    async *onNext(next, step) {
      // Several predicates can be in flight at once. Once one of them returns
      // false, the items whose predicates settle later are dropped, and so
      // are their errors (#158). A sync predicate is decided right away, so
      // a false stops the items read ahead before their predicate is called.
      let keep: boolean;
      try {
        const result = predicate(next);
        keep = result instanceof Promise ? await result : result;
      } catch (error) {
        if (step.stopped) return;
        throw error;
      }
      if (!keep) step.stop();
      else if (!step.stopped) yield next;
    },
  };
}
