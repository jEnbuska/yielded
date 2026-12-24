import { asCount } from "./utils.ts";
import type { ICreateOperator } from "../protocol.ts";

/**
 * Skips the first `count` items and gives the rest.
 *
 * @param count A whole number from 0, or `Infinity`. It is read as
 *   `Iterator.prototype.take` reads its argument, so `2.9` and `"2"` are 2.
 * @returns An operator for `Yielded(source, …operators)`.
 * @throws {RangeError} When `count` is negative or `NaN`.
 * @throws {TypeError} When `count` is a symbol or a bigint.
 * @example
 * ```ts
 * await Yielded([1, 2, 3, 4], Yielded.drop(2)).toArray();
 * // => [3, 4]
 * ```
 */
export function drop<T>(count: number): ICreateOperator<T> {
  const size = asCount("drop", count);
  return function initDrop() {
    return {
      maxConcurrent: 1, // it counts its items, which one copy does alone
      run: async function* runDrop() {
        for (let left = size; left > 0; left--) yield { type: "READ" };
        while (true) {
          const data = yield { type: "READ" };
          yield { type: "WRITE", data };
        }
      },
    };
  };
}
