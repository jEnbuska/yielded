import { asCount } from "./utils.ts";
import type { ICreateOperator } from "../protocol.ts";

/** Skips the first `count` items and gives the rest. */
export function drop<T>(count: number): ICreateOperator<T> {
  const size = asCount("drop", count);
  return function initDrop() {
    return {
      // It counts its items, which one copy does alone.
      copies: 1,
      run: async function* runDrop() {
        let left = size;
        // Counted before the read, so that copies drop the first ones read.
        while (left-- > 0) yield { type: "READ" };
        while (true) {
          const data = yield { type: "READ" };
          yield { type: "WRITE", data };
        }
      },
    };
  };
}
