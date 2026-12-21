import { assertIsCallback } from "../utils/callback.ts";
import { assertIsOneCopy } from "../utils/order.ts";
import type { ICreateOperator } from "../runner/protocol.ts";
import { notEmptyArray } from "../utils/array.ts";

/**
 * Groups items into arrays. `predicate` gets the group so far and the next
 * item, and `false` from it gives the group on and starts a new one with
 * that item. A `Promise` it returns is awaited. The last group is given
 * when the source ends. A group is never empty, and its type says so.
 *
 * It needs its items one at a time, so it runs as one copy: in the source's
 * order in "one-per-step", and in the order they arrive in "unordered".
 * `Yielded(…)` throws a `TypeError` when it runs in "many-per-step".
 */
export function batch<T>(
  predicate: (
    acc: [T, ...T[]],
    next: T,
    index: number,
  ) => boolean | Promise<boolean>,
): ICreateOperator<T, [T, ...T[]]> {
  assertIsCallback("batch", "predicate", predicate);
  return {
    // It holds the group, which one copy does alone.
    concurrent: 1,
    init: function initBatch({ order }) {
      // The predicate is asked about the group, so an item can't get to it
      // before the one ahead of it is in its group.
      assertIsOneCopy("batch", order);
      return async function* runBatch() {
        // In the generator: there is one copy of it.
        let nextIndex = 0;
        let group: T[] = [];
        try {
          while (true) {
            const next = yield { type: "READ" };
            const index = nextIndex++;
            if (!notEmptyArray(group)) {
              group = [next];
              continue;
            }
            if (await predicate(group, next, index)) {
              group.push(next);
              continue;
            }
            const data = group;
            group = [next];
            yield { type: "WRITE", data };
          }
        } catch (error) {
          // Or `finally` would give the group before the error.
          group = [];
          throw error;
        } finally {
          // The source ended: it gives what it held.
          if (notEmptyArray(group)) {
            yield { type: "WRITE", data: group };
          }
        }
      };
    },
  };
}
