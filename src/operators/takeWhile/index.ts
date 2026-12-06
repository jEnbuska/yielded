import type {
  IMaybeAsync,
  INextYielded,
  IYieldedFlow,
} from "../../general/types.ts";
import type { IYieldedAsyncGenerator } from "../../generators/async/types.ts";
import type { IYieldedSyncGenerator } from "../../generators/sync/types.ts";
import type { ICallbackReturn } from "../../generators/types.ts";

export interface IYieldedTakeWhile<
  T,
  TFlow extends Exclude<IYieldedFlow, "parallel">,
> {
  /**
   * Yields items while `predicate` returns `true`. At the first `false`, that
   * item and every one after it are dropped, and the source is closed.
   *
   * It's in the sync and async flows. After `parallel(count)`, switch to the
   * async flow with `awaited()` first. Items then reach `takeWhile` in the
   * order the parallel steps finish in, not the source's order.
   *
   * @example
   * ```ts
   * Yielded.from([1, 2, 3, 4, 1])
   *   .takeWhile((n) => n < 3)
   *   .toArray(); // => [1, 2]
   *
   * await Yielded.from(pages)
   *   .parallel(3)
   *   .map(fetchPage)
   *   .awaited()
   *   .takeWhile((page) => page.hasMore)
   *   .toArray();
   * ```
   *
   * @see {@link https://github.com/jEnbuska/yielded/blob/main/src/operators/takeWhile/README.md | takeWhile in the docs}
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
