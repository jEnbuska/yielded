import { assertIsCallback } from "../utils/callback.ts";
import { assertIsOnePerStep } from "../utils/order.ts";
import type { ICreateOperator } from "../runner/protocol.ts";

/**
 * Gives items until `predicate` returns `false` for one, then finishes, and
 * the source is closed. It answers at once: a `Promise` is not awaited, and
 * its type refuses one.
 *
 * It needs its items one at a time, in order: `Yielded(…)` throws a
 * `TypeError` when it runs in another order than "one-per-step".
 */
export function takeWhile<T, R extends T>(
  predicate: (next: T, index: number) => next is R,
): ICreateOperator<T, R>;
export function takeWhile<T>(
  predicate: (next: T, index: number) => boolean,
): ICreateOperator<T>;
export function takeWhile(
  predicate: (next: any, index: number) => boolean,
): ICreateOperator<any> {
  assertIsCallback("takeWhile", "predicate", predicate);
  return function createTakeWhile({ order }) {
    // It stops at the first item to fail, which has to be the first of the
    // source that does.
    assertIsOnePerStep("takeWhile", order);
    let index = 0;
    let isStopped = false;
    return async function* runTakeWhile() {
      while (!isStopped) {
        const data = yield { type: "READ" };
        // Another copy may have stopped it during the read.
        if (isStopped) return;
        if (!predicate(data, index++)) isStopped = true;
        else yield { type: "WRITE", data };
      }
    };
  };
}
