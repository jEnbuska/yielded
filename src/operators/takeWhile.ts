import { assertIsCallback } from "../utils/callback.ts";
import {
  READ,
  giveAndRead,
  type IYieldedOperator,
} from "../runner/protocol.ts";

/**
 * Gives items until `predicate` returns a falsy value for one, then finishes,
 * and the source is closed. The predicate is sync.
 */
export function* takeWhile<T>(
  predicate: (next: T, index: number) => unknown,
): IYieldedOperator<T> {
  assertIsCallback("takeWhile", "predicate", predicate);
  let index = 0;
  let next = yield READ;
  while (predicate(next, index++)) next = yield giveAndRead(next);
}
