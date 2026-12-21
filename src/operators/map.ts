import { assertIsCallback } from "../utils/callback.ts";
import type { ICreateOperator } from "../runner/protocol.ts";

/**
 * Gives what `mapper` returns for each item. A `Promise` it returns is
 * awaited, and the next operator gets what it resolves to.
 */
export function map<TIn, TOut>(
  mapper: (next: TIn, index: number) => TOut,
): ICreateOperator<TIn, Awaited<TOut>> {
  assertIsCallback("map", "mapper", mapper);
  return {
    init: function initMap() {
      let index = 0;
      return async function* runMap() {
        while (true) {
          const next = yield { type: "READ" };
          yield { type: "WRITE", data: await mapper(next, index++) };
        }
      };
    },
  };
}
