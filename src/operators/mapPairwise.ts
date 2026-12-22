import { assertIsCallback } from "./utils.ts";
import type { ICreateOperator } from "../protocol.ts";

/**
 * Gives what `mapper` returns for each item and the one before it, so a
 * source of n items gives n - 1, and one of fewer than two gives nothing. A
 * `Promise` it returns is awaited.
 */
export function mapPairwise<T, TOut>(
  mapper: (previous: T, next: T) => TOut,
): ICreateOperator<T, Awaited<TOut>> {
  assertIsCallback("mapPairwise", "mapper", mapper);
  return function initMapPairwise() {
    /** In an object, because an item can be `undefined`. */
    let previous: { data: T } | undefined;
    return {
      run: async function* runMapPairwise() {
        while (true) {
          const next = yield { type: "READ" };
          const before = previous;
          previous = { data: next };
          if (!before) continue;
          yield { type: "WRITE", data: await mapper(before.data, next) };
        }
      },
    };
  };
}
