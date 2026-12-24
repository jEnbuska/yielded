import { assertIsCallback } from "./utils.ts";
import type { ICreateOperator } from "../protocol.ts";

/**
 * Gives items until `predicate` returns a falsy value for one, then
 * finishes: that item and everything after it are not given, and the source
 * is closed.
 *
 * A `Promise` the predicate returns is awaited. It is asked about one item
 * at a time, whatever the pipeline's `concurrent` is: in the source's order
 * in `"many-per-step"` and `"one-per-step"`, and in the order the items get
 * to it in `"unordered"`.
 *
 * @param predicate Called with each item and its index, which counts from 0.
 * @returns An operator for `Yielded(source, …operators)`.
 * @throws {TypeError} When `predicate` isn't a function.
 * @example
 * ```ts
 * await Yielded([1, 2, 5, 1], Yielded.takeWhile((n) => n < 3)).toArray();
 * // => [1, 2]
 * ```
 */
export function takeWhile<T, R extends T>(
  predicate: (next: T, index: number) => next is R,
): ICreateOperator<T, R>;
export function takeWhile<T>(
  predicate: (next: T, index: number) => boolean | Promise<boolean>,
): ICreateOperator<T>;
export function takeWhile(
  predicate: (next: any, index: number) => boolean | Promise<boolean>,
): ICreateOperator<any> {
  assertIsCallback("takeWhile", "predicate", predicate);
  return function initTakeWhile() {
    return {
      maxConcurrent: 1, // it stops at the first item to fail, which one copy sees alone: no other copy may get past that item
      run: async function* runTakeWhile() {
        let index = 0; // in the generator: there is one copy of it
        while (true) {
          const data = yield { type: "READ" };
          if (!(await predicate(data, index++))) return;
          yield { type: "WRITE", data };
        }
      },
    };
  };
}
