import { assertIsCallback } from "../utils/callback.ts";
import { assertIsOnePerStep } from "../utils/order.ts";
import type { ICreateOperator } from "../runner/protocol.ts";

/**
 * Groups items into arrays. `predicate` gets the group so far and the next
 * item, and `false` from it gives the group on and starts a new one with
 * that item. It answers at once: a `Promise` is not awaited, and its type
 * refuses one. The last group is given when the source ends. A group is
 * never empty, and its type says so.
 *
 * It needs its items one at a time, in order: `Yielded(…)` throws a
 * `TypeError` when it runs in another order than "one-per-step".
 */
export function batch<T>(
  predicate: (acc: [T, ...T[]], next: T, index: number) => boolean,
): ICreateOperator<T, [T, ...T[]]> {
  assertIsCallback("batch", "predicate", predicate);
  return function createBatch({ order }) {
    // The predicate is asked about the group, so an item can't get to it
    // before the one ahead of it is in its group.
    assertIsOnePerStep("batch", order);
    type IGroup = [T, ...T[]];
    let nextIndex = 0;
    let group: T[] = [];
    let copies = 0;
    return async function* runBatch() {
      copies++;
      try {
        while (true) {
          const next = yield { type: "READ" };
          const index = nextIndex++;
          if (group.length === 0 || predicate(group as IGroup, next, index)) {
            group.push(next);
            continue;
          }
          // The new group first: another copy may add to it during the WRITE.
          const data = group as IGroup;
          group = [next];
          yield { type: "WRITE", data };
        }
      } catch (error) {
        // Or `finally` would give the group before the error.
        group = [];
        throw error;
      } finally {
        // The source ended. The last copy gives what all of them held.
        if (--copies === 0 && group.length > 0) {
          yield { type: "WRITE", data: group as IGroup };
        }
      }
    };
  };
}
