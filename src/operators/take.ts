import { toCount } from "../utils/count.ts";
import type { ICreateOperator } from "../runner/protocol.ts";

/**
 * Gives the first `count` items, then finishes without reading another, and
 * the source is closed. `take(0)` reads nothing.
 */
export function take<T>(count: number): ICreateOperator<T> {
  const size = toCount("take", count);
  return function createTake() {
    let left = size;
    return function* runTake() {
      // Counted before the read, so that copies never read more than `size`.
      while (left-- > 0) {
        const data = yield { type: "READ" };
        yield { type: "WRITE", data };
      }
    };
  };
}
