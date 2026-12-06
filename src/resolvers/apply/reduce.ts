import type { IMaybeAsync, IYieldedFlow } from "../../general/types.ts";
import type { IYieldedAsyncGenerator } from "../../generators/async/types.ts";
import type { PipeSignal } from "../../generators/source.ts";
import type { ICallbackReturn } from "../../generators/types.ts";
import { type IParallelResolverSubConfig } from "../parallel/ParallelGeneratorResolver.ts";
import type { IResolverReturn } from "../types.ts";
import { getEmptySlot, isEmptySlot } from "./utils/emptySlot.ts";

export interface IYieldedReduce<T, TFlow extends IYieldedFlow> {
  /**
   * See {@link https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Iterator/reduce}
   *
   * Reduces the items produced by the generator into a single value.
   *
   * Iterates through all items in the generator, passing each item and
   * the accumulated result to the provided `reducer` function. The value
   * returned by the reducer becomes the accumulator for the next iteration.
   *
   * There are two modes:
   *
   * 1. **With `initialValue`**
   *    The accumulator is initialized to the provided `initialValue`. This
   *    overload always returns a resolved value of type `TOut`.
   *    `initialValue` is a plain value in every flow, as in the native
   *    `reduce`: it is not awaited, so `await` a Promise before passing it.
   *    In the async and parallel flows, the reducer may return a Promise,
   *    which is awaited before the next call.
   *
   * 2. **Without `initialValue`**
   *    The first item of the generator is used as the initial accumulator.
   *    If the generator is empty, the result is `undefined`.
   *
   * @example
   * ```ts
   * // With `initialValue`
   * Yielded.from([1,2,3,4,5])
   *   .reduce((sum, n) => sum + n, 0) satisfies number // 15
   *   ```
   * ```ts
   * // Without `initialValue`
   * Yielded.from([1,2,4,3])
   *   .reduce((acc, next) => acc < next ? next : acc) satisfies number // 4
   * ```
   * ```ts
   * // Without `initialValue` and no values produced
   * Yielded.from<number>([])
   *   .reduce((acc, next) => acc < next ? next : acc) satisfies number // throw TypeError
   * ```
   * ```ts
   * // With `initialValue`
   * Yielded.from<number>([])
   *   .reduce((sum, n) => sum + n, 0) satisfies number // 0
   * ```
   */
  reduce<TOut>(
    reducer: (
      acc: TOut,
      next: T,
      index: number,
    ) => ICallbackReturn<TOut, TFlow>,
    initialValue: TOut,
  ): IResolverReturn<TOut, TFlow>;
  reduce(
    reducer: (acc: T, next: T, index: number) => ICallbackReturn<T, TFlow>,
  ): IResolverReturn<T, TFlow>;
}

export async function reduceAsync<T>(
  generator: IYieldedAsyncGenerator<T>,
  reducer: (acc: T, next: T, index: number) => IMaybeAsync<T>,
): Promise<T>;
export async function reduceAsync<T, TOut>(
  generator: IYieldedAsyncGenerator<T>,
  reducer: (acc: TOut, next: T, index: number) => IMaybeAsync<TOut>,
  initialValue: TOut,
): Promise<TOut>;
export async function reduceAsync(
  generator: IYieldedAsyncGenerator,
  reducer: (acc: unknown, next: unknown, index: number) => unknown,
  ...rest: [unknown] | []
): Promise<unknown> {
  let acc: unknown;
  let index = 0;
  if (rest.length) {
    acc = rest[0];
  } else {
    const first = await generator.next();
    if (first.done) {
      throw new TypeError(
        `AsyncYielded.reduce requires an initial value or an iterator that is not done.`,
      );
    }
    acc = first.value;
    index = 1;
  }
  for await (const next of generator) {
    acc = await reducer(acc, next, index++);
  }
  return acc;
}

export function reduceParallel<T>(
  signal: PipeSignal | undefined,
  reducer: (acc: T, next: T, index: number) => IMaybeAsync<T>,
): IParallelResolverSubConfig<T, T>;
export function reduceParallel<T, TOut>(
  signal: PipeSignal | undefined,
  reducer: (acc: TOut, next: T, index: number) => IMaybeAsync<TOut>,
  initialValue: TOut,
): IParallelResolverSubConfig<T, TOut>;
export function reduceParallel(
  signal: PipeSignal | undefined,
  reducer: (acc: unknown, next: unknown, index: number) => unknown,
  ...rest: [unknown] | []
): IParallelResolverSubConfig<unknown, unknown> {
  let acc: unknown | symbol = rest.length ? rest[0]! : getEmptySlot();
  let index = 0;
  // One reducer call at a time, in the order the items resolve. Once one
  // rejects, or the signal aborts, the chain skips the rest, so the reducer
  // isn't called again.
  let reduced: Promise<void> = Promise.resolve();
  return {
    name: "reduce",
    onNext(value) {
      reduced = reduced.then(async () => {
        signal?.throwIfAborted();
        if (isEmptySlot(acc)) {
          acc = value;
          index++;
          return;
        }
        acc = await reducer(acc, value, index++);
      });
      return reduced;
    },
    async onDone(resolve) {
      if (!isEmptySlot(acc)) {
        return resolve(acc);
      }
      throw new TypeError(
        `ParallelYielded.reduce requires an initial value or an iterator that is not done.`,
      );
    },
  };
}
