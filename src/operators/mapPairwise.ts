import { assertIsCallback } from "../utils/callback.ts";
import type { ICreateOperator } from "../runner/protocol.ts";

/**
 * Gives what `mapper` returns for each item and the one before it, so a
 * source of n items gives n - 1, and one of fewer than two gives nothing. A
 * `Promise` it returns is awaited.
 */
export function mapPairwise<T, TOut>(
  mapper: (previous: T, next: T) => TOut | PromiseLike<TOut>,
): ICreateOperator<T, TOut> {
  assertIsCallback("mapPairwise", "mapper", mapper);
  return function createMapPairwise() {
    /** In an object, because an item can be `undefined`. */
    let previous: { data: T } | undefined;
    return function* runMapPairwise() {
      while (true) {
        const next = yield { type: "READ" };
        const before = previous;
        previous = { data: next };
        if (before) yield { type: "WRITE", data: mapper(before.data, next) };
      }
    };
  };
}
