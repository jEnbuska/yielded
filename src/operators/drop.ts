import { asCount } from "./utils.ts";
import type { ICreateOperator } from "../protocol.ts";

/** Skips the first `count` items and gives the rest. */
export function drop<T>(count: number): ICreateOperator<T> {
  const size = asCount("drop", count);
  return function initDrop() {
    return {
      maxConcurrent: 1, // it counts its items, which one copy does alone
      run: async function* runDrop() {
        for (let left = size; left > 0; left--) yield { type: "READ" };
        while (true) {
          const data = yield { type: "READ" };
          yield { type: "WRITE", data };
        }
      },
    };
  };
}
