import { toCount } from "../utils/count.ts";
import type { ICreateOperator } from "../runner/protocol.ts";

/** Skips the first `count` items and gives the rest. */
export function drop<T>(count: number): ICreateOperator<T> {
  const size = toCount("drop", count);
  return {
    // It counts its items, which one copy does alone.
    concurrent: 1,
    init: function initDrop() {
      let left = size;
      return async function* runDrop() {
        // Counted before the read, so that copies drop the first ones read.
        while (left-- > 0) yield { type: "READ" };
        while (true) {
          const data = yield { type: "READ" };
          yield { type: "WRITE", data };
        }
      };
    },
  };
}
