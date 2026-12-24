import { asCount } from "./utils.ts";
import type { ICreateOperator } from "../protocol.ts";

/**
 * Gives every item but the last `count`. It holds `count` items back to know
 * which are the last, so each item is given `count` reads late.
 *
 * @param count A whole number from 0, or `Infinity`. It is read as
 *   `Iterator.prototype.take` reads its argument, so `2.9` and `"2"` are 2.
 * @returns An operator for `Yielded(source, …operators)`.
 * @throws {RangeError} When `count` is negative or `NaN`.
 * @throws {TypeError} When `count` is a symbol or a bigint.
 * @example
 * ```ts
 * await Yielded([1, 2, 3], Yielded.dropLast(1)).toArray();
 * // => [1, 2]
 * ```
 */
export function dropLast<T>(count: number): ICreateOperator<T> {
  const size = asCount("dropLast", count);
  return function initDropLast() {
    return {
      maxConcurrent: 1, // it holds the last items, which one copy does alone
      run: async function* runDropLast() {
        const held: T[] = [];
        while (true) {
          held.push(yield { type: "READ" });
          if (held.length > size) yield { type: "WRITE", data: held.shift()! };
        }
      },
    };
  };
}
