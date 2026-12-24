import { assertIsCallback } from "./utils.ts";
import type { ICreateOperator } from "../protocol.ts";
import { isNonEmptyArray } from "../utils/array.ts";

/**
 * Groups items into arrays. `predicate` gets the group so far and the next
 * item, and `false` from it gives the group on and starts a new one with
 * that item. A `Promise` it returns is awaited. The last group is given
 * when the source ends. A group is never empty, and its type says so.
 *
 * It needs its items one at a time, so it runs as one copy in every order:
 * in the source's order in "many-per-step" and "one-per-step", and in the
 * order they arrive in "unordered".
 */
export function batch<T>(
  predicate: (
    acc: [T, ...T[]],
    next: T,
    index: number,
  ) => boolean | Promise<boolean>,
): ICreateOperator<T, [T, ...T[]]> {
  assertIsCallback("batch", "predicate", predicate);
  return function initBatch() {
    return {
      maxConcurrent: 1, // it holds the group, which one copy does alone: the predicate is asked about the group, so an item can't get to it before the one ahead of it is in its group
      run: async function* runBatch() {
        let nextIndex = 0; // in the generator: there is one copy of it
        let group: T[] = [];
        try {
          while (true) {
            const next = yield { type: "READ" };
            const index = nextIndex++;
            if (!isNonEmptyArray(group)) {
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
          group = []; // or `finally` would give the group before the error
          throw error;
        } finally {
          if (isNonEmptyArray(group)) yield { type: "WRITE", data: group }; // the source ended: it gives what it held
        }
      },
    };
  };
}
