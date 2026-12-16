import { toCount } from "../utils/count.ts";
import { type IYieldedOperator } from "../runner/protocol.ts";

/** Skips the first `count` items and gives the rest. */
export function* drop<T>(count: number): IYieldedOperator<T> {
  let left = toCount("drop", count);
  while (left-- > 0) yield { type: "READ" };
  while (true) {
    const data = yield { type: "READ" };
    yield { type: "WRITE", data };
  }
}
