import { assertIsCallback } from "./utils.ts";
import type { ICreateOperator } from "../protocol.ts";

/**
 * Calls `callback` with each item and gives the item on unchanged: for
 * logging, counting or another side effect.
 *
 * A `Promise` the callback returns is awaited before the item goes on, so
 * its rejection fails the pipeline. What it resolves to is ignored.
 *
 * @param callback Called with each item and its index, which counts from 0.
 * @returns An operator for `Yielded(source, …operators)`.
 * @throws {TypeError} When `callback` isn't a function.
 * @example
 * ```ts
 * await Yielded(
 *   [1, 2],
 *   Yielded.tap((n) => console.log("read", n)),
 *   Yielded.map((n) => n * 2),
 * ).toArray();
 * // logs "read 1", then "read 2"
 * // => [2, 4]
 * ```
 */
export function tap<T>(
  callback: (next: T, index: number) => unknown,
): ICreateOperator<T> {
  assertIsCallback("tap", "callback", callback);
  return function initTap() {
    let index = 0;
    return {
      run: async function* runTap() {
        while (true) {
          const data = yield { type: "READ" };
          await callback(data, index++);
          yield { type: "WRITE", data };
        }
      },
    };
  };
}
