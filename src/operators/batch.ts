import { assertIsCallback } from "./utils.ts";
import type { ICreateOperator } from "../protocol.ts";
import { isNonEmptyArray } from "../utils/array.ts";

/**
 * Groups the items into arrays. `predicate` is asked whether the next item
 * belongs to the group so far: a truthy answer adds it, and a falsy one
 * gives the group on and starts a new one with that item. The last group is
 * given when the source ends. A group is never empty, and its type says so.
 *
 * A `Promise` the predicate returns is awaited. It is asked about one item
 * at a time, whatever the pipeline's `concurrent` is: in the source's order
 * in `"many-per-step"` and `"one-per-step"`, and in the order the items get
 * to it in `"unordered"`.
 *
 * @param predicate Called with the group so far, the next item and that
 *   item's index, which counts from 0. It isn't called for the first item.
 * @returns An operator for `Yielded(source, …operators)`.
 * @throws {TypeError} When `predicate` isn't a function.
 * @example
 * ```ts
 * await Yielded([1, 2, 3], Yielded.batch((group) => group.length < 2)).toArray();
 * // => [[1, 2], [3]]
 *
 * // A new group when the day changes:
 * await Yielded(
 *   [{ day: 1 }, { day: 1 }, { day: 2 }],
 *   Yielded.batch((group, next) => group[0].day === next.day),
 * ).toArray();
 * // => [[{ day: 1 }, { day: 1 }], [{ day: 2 }]]
 * ```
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
