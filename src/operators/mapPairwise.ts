import { assertIsCallback } from "./utils.ts";
import type { ICreateOperator } from "../protocol.ts";

/**
 * Gives what `mapper` returns for each item and the one before it. A source
 * of n items gives n - 1, and one of fewer than two gives nothing. A
 * `Promise` the mapper returns is awaited.
 *
 * @param mapper Called with the item before and the item itself.
 * @returns An operator for `Yielded(source, …operators)`.
 * @throws {TypeError} When `mapper` isn't a function.
 * @example
 * ```ts
 * await Yielded(
 *   [1, 2, 4],
 *   Yielded.mapPairwise((previous, next) => next - previous),
 * ).toArray();
 * // => [1, 2]
 * ```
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
