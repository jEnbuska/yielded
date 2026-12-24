import { assertIsCallback } from "./utils.ts";
import type { ICreateOperator } from "../protocol.ts";

/**
 * Gives what `mapper` returns for each item.
 *
 * A `Promise` the mapper returns is awaited, and the next operator gets what
 * it resolves to: one at a time and in order, unless the pipeline has a
 * `concurrent`. If it rejects, or the mapper throws, the pipeline rejects
 * with that error.
 *
 * @param mapper Called with each item and its index, which counts from 0.
 * @returns An operator for `Yielded(source, …operators)`.
 * @throws {TypeError} When `mapper` isn't a function.
 * @example
 * ```ts
 * await Yielded([1, 2, 3], Yielded.map((n) => n * 2)).toArray();
 * // => [2, 4, 6]
 *
 * // An async mapper is awaited, here three at a time:
 * await Yielded(ids, Yielded.map((id) => loadUser(id)), {
 *   concurrent: 3,
 * }).toArray();
 * ```
 */
export function map<TIn, TOut>(
  mapper: (next: TIn, index: number) => TOut,
): ICreateOperator<TIn, Awaited<TOut>> {
  assertIsCallback("map", "mapper", mapper);
  return function initMap() {
    let index = 0;
    return {
      run: async function* runMap() {
        while (true) {
          const next = yield { type: "READ" };
          yield { type: "WRITE", data: await mapper(next, index++) };
        }
      },
    };
  };
}
