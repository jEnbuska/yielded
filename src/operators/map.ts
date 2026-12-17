import { assertIsCallback } from "../utils/callback.ts";
import type { ICreateOperator } from "../runner/protocol.ts";

/**
 * Gives what `mapper` returns for each item, as it is: a `Promise` it returns
 * is the next item, unless `Yielded.resolve(Yielded.map(mapper))` awaits it.
 */
export function map<TIn, TOut>(
  mapper: (next: TIn, index: number) => TOut,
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
