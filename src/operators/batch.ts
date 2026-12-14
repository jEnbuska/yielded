import { assertIsCallback } from "../utils/callback.ts";
import {
  END,
  give,
  type IYieldedEnd,
  type IYieldedHandleNext,
  type IYieldedOperator,
} from "../runner/protocol.ts";

/** Read the next item for me, and tell me when there are no more. */
const READ_OR_END = { more: true, awaited: false, end: true } as const;

function* batches<T>(
  predicate: (acc: T[], next: T, index: number) => unknown,
): Generator<IYieldedHandleNext<T[]>, void, T | IYieldedEnd> {
  let index = 0;
  let acc: T[] = [];
  let next = yield READ_OR_END;
  while (next !== END) {
    if (acc.length > 0 && !predicate(acc, next, index)) {
      yield give(acc);
      acc = [];
    }
    acc.push(next);
    index++;
    next = yield READ_OR_END;
  }
  if (acc.length > 0) yield give(acc);
}

/**
 * Groups items into arrays. `predicate` gets the group so far and the next
 * item, and a falsy value from it gives the group on and starts a new one
 * with that item. The last group is given when the source ends.
 */
export function batch<T>(
  predicate: (acc: T[], next: T, index: number) => unknown,
): IYieldedOperator<T, T[]> {
  assertIsCallback("batch", "predicate", predicate);
  // The generator also takes `END`, which the runner gives it, not a caller.
  return batches(predicate) as IYieldedOperator<T, T[]>;
}
