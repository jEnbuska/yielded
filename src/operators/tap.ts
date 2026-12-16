import { assertIsCallback } from "../utils/callback.ts";
import { type IYieldedOperator } from "../runner/protocol.ts";

/** Calls `callback` with each item and gives the item on unchanged. */
export function* tap<T>(
  callback: (next: T, index: number) => unknown,
): IYieldedOperator<T> {
  assertIsCallback("tap", "callback", callback);
  let index = 0;
  while (true) {
    const data = yield { type: "READ" };
    yield { type: "TAP", data: callback(data, index++) };
    yield { type: "WRITE", data };
  }
}
