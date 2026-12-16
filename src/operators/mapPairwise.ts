import { assertIsCallback } from "../utils/callback.ts";
import { type IYieldedOperator } from "../runner/protocol.ts";

/**
 * Gives what `mapper` returns for each item and the one before it, so a
 * source of n items gives n - 1, and one of fewer than two gives nothing.
 */
export function* mapPairwise<T, TOut>(
  mapper: (previous: T, next: T) => TOut,
): IYieldedOperator<T, TOut> {
  assertIsCallback("mapPairwise", "mapper", mapper);
  let previous = yield { type: "READ" };
  while (true) {
    const next = yield { type: "READ" };
    const data = mapper(previous, next);
    previous = next;
    yield { type: "WRITE", data };
  }
}
