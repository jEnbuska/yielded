import { assertIsCallback } from "../utils/callback.ts";
import type { ICreateOperator, IYieldedOperator } from "../runner/protocol.ts";

/**
 * Groups items into arrays. `predicate` gets the group so far and the next
 * item, and a falsy value from it gives the group on and starts a new one
 * with that item. The last group is given when the source ends.
 */
export function batch<T>(
  predicate: (acc: T[], next: T, index: number) => unknown,
): ICreateOperator<T, T[]> {
  assertIsCallback("batch", "predicate", predicate);
  return function* (): IYieldedOperator<T, T[]> {
    let index = 0;
    let data: T[] = [];
    try {
      while (true) {
        const next = yield { type: "READ" };
        if (data.length > 0) {
          const fits = yield {
            type: "TAP",
            data: predicate(data, next, index),
          };
          if (!fits) {
            yield { type: "WRITE", data };
            data = [];
          }
        }
        data.push(next);
        index++;
      }
    } catch (error) {
      data = [];
      throw error;
    } finally {
      // The source ended. `catch` keeps this from hiding an error.
      // oxlint-disable-next-line no-unsafe-finally
      if (data.length > 0) return { type: "WRITE", data };
    }
  };
}
