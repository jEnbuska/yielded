// The resolvers that run the pipeline for what it does, not for a value.
import { assertIsCallback } from "../operators/utils.ts";

export async function forEach<T>(
  pipeline: AsyncIterable<T>,
  callback: (next: T, index: number) => unknown,
): Promise<void> {
  assertIsCallback("forEach", "callback", callback);
  let index = 0;
  for await (const next of pipeline) callback(next, index++);
}

/** Reads the pipeline to its end and gives nothing. */
export async function consume<T>(pipeline: AsyncIterable<T>): Promise<void> {
  for await (const _next of pipeline);
}
