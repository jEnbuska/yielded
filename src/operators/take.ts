import { asCount } from "./utils.ts";
import type { ICreateOperator } from "../protocol.ts";

/**
 * Gives the first `count` items, then finishes without reading another, and
 * the source is closed. `take(0)` reads nothing.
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
