import { assertIsCallback } from "../utils/callback.ts";
import type { ICreateOperator } from "../runner/protocol.ts";

/**
 * Gives what `mapper` returns for each item. A `Promise` it returns is
 * awaited before the next operator reads it, which gets what it resolves to.
 */
export function map<TIn, TOut>(
  mapper: (next: TIn, index: number) => TOut,
): ICreateOperator<TIn, TOut> {
  assertIsCallback("map", "mapper", mapper);
  return function createMap() {
    let index = 0;
    return async function* runMap() {
      while (true) {
        const next = yield { type: "READ" };
        yield { type: "WRITE", data: mapper(next, index++) };
      }
    };
  };
}
