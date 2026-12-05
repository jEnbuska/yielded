import type { INextYielded, IYieldedFlow } from "../../general/types.ts";
import type { IYieldedAsyncGenerator } from "../async/types.ts";
import type { IYieldedSignalHolder } from "../source.ts";
import type { IYieldedSyncGenerator } from "../sync/types.ts";
import type { IYieldedGenerator } from "../types.ts";
import type { IYieldedSource } from "../step.ts";

export interface IYieldedLift<T, TFlow extends IYieldedFlow> {
  /**
   * Accepts a custom generator function (“middleware”) that receives the
   * current generator and produces a new generator. This allows full control
   * over how items are processed, transformed, or filtered before they
   * continue downstream.
   *
   * The middleware function can yield transformed items of any type `TOut`,
   * and the returned sequence will continue to support chaining of other
   * `Yielded` operations.
   *
   * In the sync flow the middleware gets and returns a sync generator, and in
   * the async flow an async one, whose items it can await. The parallel flow
   * has no `lift`.
   *
   * The middleware is called lazily, when the pipeline is first pulled, not
   * when `lift` is called.
   *
   * Its second argument is the pipeline's `signal`, given to `Yielded.from`
   * for an async source, to `awaited()` or to `parallel()`, even one after
   * `lift`, or `undefined` when there's none, as in a pipeline that stays
   * sync: the one callback the signal is passed to. Once it aborts, the
   * resolver rejects with its reason and nothing pulls the middleware's
   * generator again, but work the middleware is waiting on goes on unless the
   * middleware stops it, for example by passing the signal on to `fetch`. A
   * middleware that takes only `generator` works as before.
   *
   * @example
   * ```ts
   * Yielded.from([1, 2, 3])
   *   .lift(function* multiplyByTwo(generator) {
   *     for (const next of generator) {
   *       yield next * 2;
   *     }
   *   })
   *   .toArray() satisfies number[] // [2, 4, 6]
   * ```
   * ```ts
   * Yielded.from([-2, 1, 2, -3, 4])
   *   .lift(function* filterNegatives(generator) {
   *     for (const next of generator) {
   *       if (next < 0) continue;
   *       yield next;
   *     }
   *   })
   *   .toArray() satisfies number[] // [1, 2, 4]
   * ```
   * ```ts
   * Yielded.from(["a", "b", "c"])
   *   .lift(function* joinStrings(generator) {
   *     const acc: string[] = [];
   *     for (const next of generator) {
   *       acc.push(next);
   *     }
   *     yield acc.join(".");
   *   })
   *   .first() satisfies string | undefined // "a.b.c"
   * ```
   * ```ts
   * const controller = new AbortController();
   * Yielded.from(urls)
   *   .awaited({ signal: controller.signal })
   *   .lift(async function* fetchAll(generator, signal) {
   *     for await (const url of generator) {
   *       const response = await fetch(url, { signal });
   *       yield await response.text();
   *     }
   *   })
   *   .toArray() satisfies Promise<string[]>
   * // controller.abort() rejects it with controller.signal.reason, and
   * // cancels the fetch in progress
   * ```
   */
  lift<TOut = never>(
    middleware: (
      generator: IYieldedGenerator<T, TFlow>,
      signal: AbortSignal | undefined,
    ) => IYieldedGenerator<TOut, TFlow>,
  ): INextYielded<TOut, TFlow>;
}

export function* liftSync<T, TOut>(
  generator: IYieldedSyncGenerator<T>,
  middleware: (
    generator: IYieldedSyncGenerator<T>,
    signal: AbortSignal | undefined,
  ) => IYieldedSyncGenerator<TOut>,
  pipeline: IYieldedSignalHolder | undefined,
): IYieldedSyncGenerator<TOut> {
  // A generator of its own, so the middleware is only called once the
  // pipeline is pulled, and the result is never the generator it was given.
  // The signal is read then too: an awaited() or parallel() after this step
  // may give it. The middleware's output isn't wrapped in untilAborted: the
  // awaited() or parallel() that has the signal already stops pulling the
  // sync steps at its abort, and yield* keeps passing throw() on to the
  // middleware.
  yield* middleware(generator, pipeline?.signal);
}

export async function* liftAsync<T, TOut>(
  input: IYieldedSource<true, T>,
  middleware: (
    generator: IYieldedSource<true, T>,
    signal: AbortSignal | undefined,
  ) => AsyncGenerator<TOut>,
  pipeline: IYieldedSignalHolder | undefined,
): IYieldedAsyncGenerator<TOut> {
  // A generator of its own, so the middleware is called only once the
  // pipeline is pulled, with the signal read then: awaited() or parallel()
  // may give it after this step. The middleware reads `input`, which stops
  // when the pipeline is returned.
  yield* middleware(input, pipeline?.signal);
}
