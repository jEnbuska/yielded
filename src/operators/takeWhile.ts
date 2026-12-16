import { assertIsCallback } from "../utils/callback.ts";
import type { ICreateOperator, IYieldedOperator } from "../runner/protocol.ts";

/**
 * Gives items until `predicate` returns a falsy value for one, then finishes,
 * and the source is closed. A `Promise` is truthy, whatever it resolves to,
 * unless `Yielded.resolve(…)` awaits it.
 */
export function takeWhile<T>(
  predicate: (next: T, index: number) => unknown,
): ICreateOperator<T> {
  assertIsCallback("takeWhile", "predicate", predicate);
  return function* (): IYieldedOperator<T> {
    let index = 0;
    let data = yield { type: "READ" };
    while (yield { type: "TAP", data: predicate(data, index++) }) {
      yield { type: "WRITE", data: data };
      data = yield { type: "READ" };
    }
  };
}
