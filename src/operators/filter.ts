import { assertIsCallback } from "./utils.ts";
import type { ICreateOperator } from "../protocol.ts";

/**
 * Gives the items `predicate` returns a truthy value for, and drops the
 * rest.
 *
 * A `Promise` the predicate returns is awaited, and what it resolves to is
 * the answer. A type guard narrows the type of the items that go on.
 *
 * @param predicate Called with each item and its index, which counts from 0.
 * @returns An operator for `Yielded(source, …operators)`.
 * @throws {TypeError} When `predicate` isn't a function.
 * @example
 * ```ts
 * await Yielded([1, 2, 3, 4], Yielded.filter((n) => n % 2 === 0)).toArray();
 * // => [2, 4]
 *
 * // A type guard: the result is a `string[]`.
 * await Yielded(
 *   [1, "a", 2, "b"],
 *   Yielded.filter((item): item is string => typeof item === "string"),
 * ).toArray();
 * // => ["a", "b"]
 * ```
 */
export function filter<T, TOut extends T>(
  predicate: (next: T, index: number) => next is TOut,
): ICreateOperator<T, TOut>;
export function filter<T>(
  predicate: (next: T, index: number) => unknown,
): ICreateOperator<T>;
export function filter<T>(
  predicate: (next: T, index: number) => unknown,
): ICreateOperator<T> {
  assertIsCallback("filter", "predicate", predicate);
  return function initFilter() {
    let index = 0;
    return {
      run: async function* runFilter() {
        while (true) {
          const data = yield { type: "READ" };
          if (await predicate(data, index++)) {
            yield { type: "WRITE", data };
          }
        }
      },
    };
  };
}
