// How a pipeline of lines ends: every operator has returned, or it failed.
import { ignoreError } from "../../utils/error.ts";
import { closeSource } from "../source.ts";
import { failLine } from "./line.ts";
import { failGenerators, type IPipeline } from "./state.ts";

export const finish = (pipeline: IPipeline) => {
  pipeline.isFinished = true;
  // Or a signal that lives on would keep the pipeline.
  pipeline.signal.removeEventListener("abort", pipeline.onAbort);
  // The loop ends.
  pipeline.changed.resolve();
};
/** The reader gets `error`, with its next `next()` if none is running. */
const reject = (pipeline: IPipeline, error: unknown) => {
  if (pipeline.reading) pipeline.reading.reject(error);
  else pipeline.failure = { error };
};
/** Every operator has returned. */
export function end(pipeline: IPipeline) {
  finish(pipeline);
  const done = () =>
    pipeline.reading?.resolve({ done: true, value: undefined });
  const closing = closeSource(pipeline);
  if (closing) closing.then(done, (error) => reject(pipeline, error));
  else done();
}
export function stop(pipeline: IPipeline, error: unknown) {
  if (pipeline.isFinished) return;
  finish(pipeline);
  // The generators that are started, in a line yet or not.
  if (pipeline.started === 0) failGenerators(pipeline.stations, error);
  for (const line of pipeline.lines) failLine(line, error);
  pipeline.lines = [];
  pipeline.ready = [];
  const closing = closeSource(pipeline);
  const report = () => reject(pipeline, error);
  // `error` is the one to report, also if closing fails. After an abort
  // nothing waits for the source, which may never close.
  if (closing && !pipeline.signal.aborted) {
    return void closing.then(report, report);
  }
  closing?.catch(ignoreError);
  report();
}
