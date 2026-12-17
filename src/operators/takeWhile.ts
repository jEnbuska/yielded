import { assertIsCallback } from "../utils/callback.ts";
import type { ICreateOperator } from "../runner/protocol.ts";

/**
 * Gives items until `predicate` returns a falsy value for one, then finishes,
 * and the source is closed. A `Promise` is truthy, whatever it resolves to,
 * unless `Yielded.resolve(…)` awaits it.
 */
export function takeWhile<T>(
  predicate: (next: T, index: number) => unknown,
): ICreateOperator<T> {
  assertIsCallback("takeWhile", "predicate", predicate);
  return function createTakeWhile() {
    let index = 0;
    let isStopped = false;
    return function* runTakeWhile() {
      while (!isStopped) {
        const data = yield { type: "READ" };
        // Another copy may have stopped it during the read, or the answer.
        if (isStopped) return;
        if (!(yield { type: "TAP", data: predicate(data, index++) })) {
          isStopped = true;
        }
        if (!isStopped) yield { type: "WRITE", data };
      }
    };
  };
}
