import { assertIsCallback } from "../utils/callback.ts";
import { type IYieldedOperator } from "../runner/protocol.ts";

/**
 * Gives the items `predicate` returns a truthy value for. A `Promise` is
 * truthy, whatever it resolves to, unless `Yielded.resolve(…)` awaits it.
 */
export function filter<T, TOut extends T>(
  predicate: (next: T, index: number) => next is TOut,
): IYieldedOperator<T, TOut>;
export function filter<T>(
  predicate: (next: T, index: number) => unknown,
): IYieldedOperator<T>;
export function* filter<T>(
  predicate: (next: T, index: number) => unknown,
): IYieldedOperator<T> {
  assertIsCallback("filter", "predicate", predicate);
  let index = 0;

  while (true) {
    const data = yield { type: "READ" };
    if (yield { type: "TAP", data: predicate(data, index++) }) {
      yield { type: "WRITE", data };
    }
  }
}
