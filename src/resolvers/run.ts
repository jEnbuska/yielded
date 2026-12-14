// The resolvers that run the pipeline for what it does, not for a value.
import { assertIsCallback } from "../utils/callback.ts";
import { END, type IYieldedResolver } from "../runner/protocol.ts";

export function* forEach<T>(
  callback: (next: T, index: number) => unknown,
): IYieldedResolver<T, void> {
  assertIsCallback("forEach", "callback", callback);
  let index = 0;
  for (let next = yield; next !== END; next = yield) callback(next, index++);
}

/** Reads the pipeline to its end and gives nothing. */
export function* consume<T>(): IYieldedResolver<T, void> {
  let next = yield;
  while (next !== END) next = yield;
}
