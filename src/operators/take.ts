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
      // It counts its items, which one copy does alone.
      copies: 1,
      run: async function* runTake() {
        let left = size;
        while (left > 0) {
          const data = yield { type: "READ" };
          // Counted when the item comes, not when it's asked for: a copy that
          // returns then never leaves another one waiting for an item it needs.
          if (left-- <= 0) return;
          yield { type: "WRITE", data };
        }
      },
    };
  };
}
