import { assertIsCallback } from "../utils/callback.ts";
import type { ICreateOperator, IYieldedOperator } from "../runner/protocol.ts";

/**
 * Gives the items `predicate` returns a truthy value for. A `Promise` is
 * truthy, whatever it resolves to, unless `Yielded.resolve(…)` awaits it.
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
  return function* (): IYieldedOperator<T> {
    let index = 0;

    while (true) {
      const data = yield { type: "READ" };
      if (yield { type: "TAP", data: predicate(data, index++) }) {
        yield { type: "WRITE", data };
      }
    }
  };
}
