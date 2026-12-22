import { assertIsCallback } from "./utils.ts";
import type { ICreateOperator } from "../protocol.ts";

/**
 * Gives the items `predicate` returns a truthy value for. A `Promise` it
 * returns is awaited, and what it resolves to is the answer.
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
