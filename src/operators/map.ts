import { assertIsCallback } from "../utils/callback.ts";
import { type IYieldedOperator } from "../runner/protocol.ts";

/**
 * Gives what `mapper` returns for each item, as it is: a `Promise` it returns
 * is the next item, unless `Yielded.resolve(Yielded.map(mapper))` awaits it.
 */
export function* map<TIn, TOut>(
  mapper: (next: TIn, index: number) => TOut,
): IYieldedOperator<TIn, TOut> {
  assertIsCallback("map", "mapper", mapper);
  let index = 0;
  while (true) {
    yield { type: "WRITE", data: mapper(yield { type: "READ" }, index++) };
  }
}
