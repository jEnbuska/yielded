import { assertIsCallback } from "../utils/callback.ts";
import {
  READ,
  giveAndRead,
  type IYieldedOperator,
} from "../runner/protocol.ts";

/** Calls `callback` with each item and gives the item on unchanged. */
export function* tap<T>(
  callback: (next: T, index: number) => unknown,
): IYieldedOperator<T> {
  assertIsCallback("tap", "callback", callback);
  let index = 0;
  let next = yield READ;
  while (true) {
    callback(next, index++);
    next = yield giveAndRead(next);
  }
}
