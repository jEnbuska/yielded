import { toCount } from "../utils/count.ts";
import type { ICreateOperator, IYieldedOperator } from "../runner/protocol.ts";

/** Skips the first `count` items and gives the rest. */
export function drop<T>(count: number): ICreateOperator<T> {
  const size = toCount("drop", count);
  return function* (): IYieldedOperator<T> {
    let left = size;
    while (left-- > 0) yield { type: "READ" };
    while (true) {
      const data = yield { type: "READ" };
      yield { type: "WRITE", data };
    }
  };
}
