import { toCount } from "../utils/count.ts";
import {
  READ,
  giveAndRead,
  type IYieldedOperator,
} from "../runner/protocol.ts";

/** Skips the first `count` items and gives the rest. */
export function* drop<T>(count: number): IYieldedOperator<T> {
  let left = toCount("drop", count);
  let next = yield READ;
  while (left-- > 0) next = yield READ;
  while (true) next = yield giveAndRead(next);
}
