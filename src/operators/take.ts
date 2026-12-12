import { toCount } from "../utils/count.ts";
import {
  READ,
  give,
  giveAndRead,
  type IYieldedOperator,
} from "../runner/protocol.ts";

/**
 * Gives the first `count` items, then finishes without reading another, and
 * the source is closed. `take(0)` reads nothing.
 */
export function* take<T>(count: number): IYieldedOperator<T> {
  let left = toCount("take", count);
  if (left === 0) return;
  let next = yield READ;
  while (--left > 0) next = yield giveAndRead(next);
  yield give(next);
}
