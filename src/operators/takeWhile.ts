import { assertIsCallback } from "./utils.ts";
import type { ICreateOperator } from "../protocol.ts";

/**
 * Gives items until `predicate` returns `false` for one, then finishes, and
 * the source is closed. A `Promise` it returns is awaited.
 *
 * It needs its items one at a time, so it runs as one copy in every order:
 * in the source's order in "many-per-step" and "one-per-step", and in the
 * order they arrive in "unordered", where it stops at the first item to
 * fail that gets to it.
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
  return function initTakeWhile() {
    return {
      maxConcurrent: 1, // it stops at the first item to fail, which one copy sees alone: no other copy may get past that item
      run: async function* runTakeWhile() {
        let index = 0; // in the generator: there is one copy of it
        while (true) {
          const data = yield { type: "READ" };
          if (!(await predicate(data, index++))) return;
          yield { type: "WRITE", data };
        }
      },
    };
  };
}
