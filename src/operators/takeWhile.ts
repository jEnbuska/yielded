import { assertIsCallback } from "../utils/callback.ts";
import { assertIsOnePerStep } from "../utils/order.ts";
import type { ICreateOperator } from "../runner/protocol.ts";

/**
 * Gives items until `predicate` returns a falsy value for one, then finishes,
 * and the source is closed. A `Promise` is truthy, whatever it resolves to,
 * unless `Yielded.resolve(…)` awaits it.
 *
 * It needs its items one at a time, in order: `Yielded(…)` throws a
 * `TypeError` when it runs in another order than "one-per-step".
 */
export function takeWhile<T, R extends T>(
  predicate: (next: T, index: number) => next is R,
): ICreateOperator<T, R>;
export function takeWhile<T>(
  predicate: (next: T, index: number) => unknown,
): ICreateOperator<T>;
export function takeWhile(
  predicate: (next: any, index: number) => unknown,
): ICreateOperator<any> {
  assertIsCallback("takeWhile", "predicate", predicate);
  return function createTakeWhile({ order }) {
    // It stops at the first item to fail, which has to be the first of the
    // source that does.
    assertIsOnePerStep("takeWhile", order);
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
