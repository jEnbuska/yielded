import { toCount } from "../utils/count.ts";
import type { ICreateOperator, IYieldedOperator } from "../runner/protocol.ts";

/**
 * Gives the first `count` items, then finishes without reading another, and
 * the source is closed. `take(0)` reads nothing.
 */
export function take<T>(count: number): ICreateOperator<T> {
  const size = toCount("take", count);
  return function* (): IYieldedOperator<T> {
    let left = size;
    while (left-- > 0) {
      const data = yield { type: "READ" };
      yield { type: "WRITE", data: data };
    }
  };
}
