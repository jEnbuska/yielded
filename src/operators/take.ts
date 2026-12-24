import { asCount } from "./utils.ts";
import type { ICreateOperator } from "../protocol.ts";

/**
 * Gives the first `count` items. Once it has them it finishes without
 * reading another, and the source is closed, so an endless source is fine.
 * `take(0)` reads nothing.
 *
 * @param count A whole number from 0, or `Infinity`. It is read as
 *   `Iterator.prototype.take` reads its argument, so `2.9` and `"2"` are 2.
 * @returns An operator for `Yielded(source, …operators)`.
 * @throws {RangeError} When `count` is negative or `NaN`.
 * @throws {TypeError} When `count` is a symbol or a bigint.
 * @example
 * ```ts
 * function* naturals() {
 *   for (let n = 1; ; n++) yield n;
 * }
 *
 * await Yielded(naturals(), Yielded.take(3)).toArray();
 * // => [1, 2, 3]
 * ```
 */
export function take<T>(count: number): ICreateOperator<T> {
  const size = asCount("take", count);
  return function initTake() {
    return {
      maxConcurrent: 1, // it counts its items, which one copy does alone
      run: async function* runTake() {
        for (let left = size; left > 0; left--) {
          const data = yield { type: "READ" };
          yield { type: "WRITE", data };
        }
      },
    };
  };
}
