import type { INextYielded, IYieldedFlow } from "../../general/types.ts";
import type { IYieldedAsyncGenerator } from "../async/types.ts";
import type { IYieldedSignalHolder } from "../source.ts";
import { untilAbortedAsync } from "./utils/untilAborted.ts";
import type { IParallelGeneratorSubConfig } from "../parallel/types.ts";
import type { IYieldedSyncGenerator } from "../sync/types.ts";

export interface IYieldedTap<T, TFlow extends IYieldedFlow> {
  /**
   * Calls the provided consumer function for each item produced by the generator
   * without modifying the items, then yields the original items to the next operation.
   *
   * The callback is for side effects and should return `void`: its return
   * value is ignored and never awaited, in any flow, so items are passed on
   * immediately. If it throws, the error reaches the caller, from the
   * resolver, in every flow.
   *
   * A callback that returns a Promise (an `async` function, for example)
   * compiles, because TypeScript allows any function where `void` is
   * expected, but its Promise isn't awaited either, and nothing handles its
   * rejection, so that becomes an unhandled rejection. To wait for async work
   * for each item, use `map` in an async or parallel pipeline.
   *
   * @example
   * ```ts
   * Yielded.from([1, 2, 3])
   *   .tap(n => console.log(n)) // logs 1, 2, 3
   *   .toArray() satisfies number[] // [1, 2, 3]
   * ```
   * ```ts
   * const storer: number[] = [];
   * Yielded.from([1, 2, 3])
   *   .tap(n => storer.push(n * 2))
   *   .consume() satisfies void
   * console.log(storer) // [2, 4, 6]
   * ```
   */
  tap(callback: (next: T, index: number) => void): INextYielded<T, TFlow>;
}

export function* tapSync<T>(
  generator: IYieldedSyncGenerator<T>,
  consumer: (next: T, index: number) => void,
): IYieldedSyncGenerator<T> {
  let index = 0;
  for (const next of generator) {
    consumer(next, index++);
    yield next;
  }
}

export async function* tapAsync<T>(
  pipeline: IYieldedSignalHolder | undefined,
  generator: IYieldedAsyncGenerator<T>,
  consumer: (next: T, index: number) => void,
): IYieldedAsyncGenerator<T> {
  let index = 0;
  for await (const next of untilAbortedAsync(generator, pipeline?.signal)) {
    consumer(next, index++);
    yield next;
  }
}

export function tapParallel<T>(
  consumer: (next: T, index: number) => void,
): IParallelGeneratorSubConfig<T> {
  let index = 0;
  return {
    name: "tap",
    async *onNext(value) {
      consumer(value, index++);
      yield value;
    },
  };
}
