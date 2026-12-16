import { assertIsCallback } from "../utils/callback.ts";
import type { ICreateOperator, IYieldedOperator } from "../runner/protocol.ts";

/** Calls `callback` with each item and gives the item on unchanged. */
export function tap<T>(
  callback: (next: T, index: number) => unknown,
): ICreateOperator<T> {
  assertIsCallback("tap", "callback", callback);
  return function* (): IYieldedOperator<T> {
    let index = 0;
    while (true) {
      const data = yield { type: "READ" };
      yield { type: "TAP", data: callback(data, index++) };
      yield { type: "WRITE", data };
    }
  };
}
