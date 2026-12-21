import { assertIsCallback } from "../utils/callback.ts";
import { assertIsOneCopy } from "../utils/order.ts";
import type { ICreateOperator } from "../runner/protocol.ts";

/**
 * Gives items until `predicate` returns `false` for one, then finishes, and
 * the source is closed. A `Promise` it returns is awaited.
 *
 * It needs its items one at a time, so it runs as one copy: in the source's
 * order in "one-per-step", and in the order they arrive in "unordered",
 * where it stops at the first item to fail that gets to it. `Yielded(…)`
 * throws a `TypeError` when it runs in "many-per-step".
 */
export function takeWhile<T, R extends T>(
  predicate: (next: T, index: number) => next is R,
): ICreateOperator<T, R>;
export function takeWhile<T>(
  predicate: (next: T, index: number) => boolean | Promise<boolean>,
): ICreateOperator<T>;
export function takeWhile(
  predicate: (next: any, index: number) => boolean | Promise<boolean>,
): ICreateOperator<any> {
  assertIsCallback("takeWhile", "predicate", predicate);
  return {
    // It stops at the first item to fail, which one copy sees alone.
    concurrent: 1,
    init: function initTakeWhile({ order }) {
      // It stops at the first item to fail, which no other copy may get past.
      assertIsOneCopy("takeWhile", order);
      return async function* runTakeWhile() {
        // In the generator: there is one copy of it.
        let index = 0;
        while (true) {
          const data = yield { type: "READ" };
          if (!(await predicate(data, index++))) return;
          yield { type: "WRITE", data };
        }
      };
    },
  };
}
