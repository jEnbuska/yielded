import type { IMaybeAsync, IYieldedFlow } from "../../flows/types.ts";
import type { IYieldedAsyncGenerator } from "../../flows/async/generatorTypes.ts";
import type { ICallbackReturn } from "../../operators/types.ts";
import type { IResolverReturn } from "../types.ts";

export interface IYieldedReduce<
  T,
  TFlow extends Exclude<IYieldedFlow, "parallel">,
> {
  /**
   * See {@link https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Iterator/reduce}
   *
   * Reduces the items produced by the generator into a single value.
   *
   * It's in the sync and async flows. After `parallel(count)`, switch to the
   * async flow with `awaited()` first. Items then reach `reduce` in the order
   * the parallel steps finish in, not the source's order; `parallel(1)` keeps
   * the source's order.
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
   *    In the async flow, the reducer may return a Promise, which is
   *    awaited before the next call.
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
   * ```ts
   * // After parallel steps
   * await Yielded.from(ids)
   *   .parallel(3)
   *   .map(fetchPrice)
   *   .awaited()
   *   .reduce((sum, price) => sum + price, 0)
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
