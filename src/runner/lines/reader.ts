// The reader's calls on a pipeline of lines: `next` and `return`.
import { ignoreError } from "../../utils/error.ts";
import { closeSource } from "../source.ts";
import { finish } from "./end.ts";
import { closeLine, takeItem } from "./line.ts";
import { begin } from "./loop.ts";
import type { IPipeline } from "./state.ts";

/** Throws what the pipeline has failed with since the last read. */
function throwIfFailed(pipeline: IPipeline) {
  if (pipeline.failure) {
    const { error } = pipeline.failure;
    pipeline.failure = undefined;
    throw error;
  }
  pipeline.signal.throwIfAborted();
}

export async function next(
  pipeline: IPipeline,
): Promise<IteratorResult<unknown, undefined>> {
  throwIfFailed(pipeline);
  if (pipeline.isFinished) return { done: true, value: undefined };
  // The item the reader had is taken only now.
  if (pipeline.given) {
    pipeline.ready.shift();
    takeItem(pipeline.given);
    pipeline.given = undefined;
  }
  pipeline.reading = Promise.withResolvers();
  // Only now, so that nothing is begun before it's asked for.
  if (pipeline.isBegun) pipeline.changed.resolve();
  else void begin(pipeline);
  pipeline.isBegun = true;
  return pipeline.reading.promise;
}

export async function close(
  pipeline: IPipeline,
): Promise<IteratorResult<unknown, undefined>> {
  finish(pipeline);
  for (const line of pipeline.lines) closeLine(line);
  pipeline.lines = [];
  pipeline.ready = [];
  await closeSource(pipeline);
  return { done: true, value: undefined };
}

/** One call runs at a time, in the order they were made. */
export function inTurn(
  pipeline: IPipeline,
  call: (pipeline: IPipeline) => Promise<IteratorResult<unknown, undefined>>,
) {
  const result = pipeline.running.then(() => call(pipeline));
  pipeline.running = result.catch(ignoreError);
  return result;
}
