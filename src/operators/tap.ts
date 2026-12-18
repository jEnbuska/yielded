import { assertIsCallback } from "../utils/callback.ts";
import type { ICreateOperator } from "../runner/protocol.ts";

/**
 * Calls `callback` with each item and gives the item on unchanged. A
 * `Promise` it returns is awaited first, so its rejection fails the pipeline.
 */
export function tap<T>(
  callback: (next: T, index: number) => unknown,
): ICreateOperator<T> {
  assertIsCallback("tap", "callback", callback);
  return function createTap() {
    let index = 0;
    return function* runTap() {
      while (true) {
        const data = yield { type: "READ" };
        yield { type: "RESOLVE", data: callback(data, index++) };
        yield { type: "WRITE", data };
      }
    };
  };
}
