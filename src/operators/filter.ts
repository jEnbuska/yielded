import { assertIsCallback } from "../utils/callback.ts";
import {
  READ,
  giveAndRead,
  type IYieldedOperator,
} from "../runner/protocol.ts";

/**
 * Gives the items `predicate` returns a truthy value for. The predicate is
 * sync: a `Promise` it returns is truthy, whatever it resolves to.
 */
export function filter<T, TOut extends T>(
  predicate: (next: T, index: number) => next is TOut,
): IYieldedOperator<T, TOut>;
export function filter<T>(
  predicate: (next: T, index: number) => unknown,
): IYieldedOperator<T>;
export function* filter<T>(
  predicate: (next: T, index: number) => unknown,
): IYieldedOperator<T> {
  assertIsCallback("filter", "predicate", predicate);
  let index = 0;
  let next = yield READ;
  while (true) {
    next = predicate(next, index++) ? yield giveAndRead(next) : yield READ;
  }
}
