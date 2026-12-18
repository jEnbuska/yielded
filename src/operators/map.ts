import { assertIsCallback } from "../utils/callback.ts";
import type { ICreateOperator } from "../runner/protocol.ts";

/**
 * Gives what `mapper` returns for each item. A `Promise` it returns is
 * awaited, and the next operator gets what it resolves to.
 */
export function map<TIn, TOut>(
  mapper: (next: TIn, index: number) => TOut | PromiseLike<TOut>,
): ICreateOperator<TIn, TOut> {
  assertIsCallback("map", "mapper", mapper);
  return function createMap() {
    let index = 0;
    return function* runMap() {
      while (true) {
        yield { type: "WRITE", data: mapper(yield { type: "READ" }, index++) };
      }
    };
  };
}
