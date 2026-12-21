// The pipeline of the "many-per-step" order: its data (`IPipeline` in
// state.ts), what its first read begins, and the one loop that runs it.
import { giveItem, goOn, outputOfLine, startLine } from "./line.ts";
import { asOpenSource, readSource } from "../source.ts";
import { end, stop } from "./end.ts";
import { addLine, settle, taker } from "./lines.ts";
import { startGenerators, type IPipeline } from "./state.ts";
import type { IYieldedSource } from "../../types.ts";

/** The data of a pipeline over an open source, with its loop waiting. */
export function startPipeline({
  source,
  ...rest
}: Pick<IPipeline, "stations" | "concurrent" | "order" | "signal"> & {
  source: IYieldedSource;
}): IPipeline {
  const changes = Promise.withResolvers<void>();
  const onAbort = () => changes.resolve();
  const pipeline: IPipeline = {
    ...rest,
    openSource: asOpenSource(source),
    isSourceOpen: true,
    isSourceReading: false,
    changed: Promise.withResolvers(),
    lines: [],
    ready: [],
    starting: [],
    started: 0,
    hasEnded: false,
    hasFailed: false,
    isSourceBusy: false,
    running: Promise.resolve(),
    isBegun: false,
    isBeginning: false,
    isFinished: false,
    onAbort,
  };
  pipeline.signal.addEventListener("abort", onAbort);
  void loop(pipeline);
  return pipeline;
}

/**
 * The first read begins the pipeline. Nothing has run before it, and
 * `pipeline.reading` is the read that waits for what this finds.
 */
export async function begin(pipeline: IPipeline) {
  const isStopped = () => pipeline.isFinished;
  pipeline.isBeginning = true;
  try {
    // 1. A generator of each operator is started, the last operator's
    //    first, each up to its first message. No order, count or runner
    //    has a part in it.
    const wantItems = await startGenerators(pipeline.stations, isStopped);
    if (isStopped()) return;

    // 2. The source's first item. Not when an operator has returned at
    //    once, as `take(0)` does: then the source is never read, only
    //    returned.
    const first = wantItems ? await readSource(pipeline) : undefined;
    if (isStopped()) return;

    // 3. Only now what depends on the order and on `concurrent`: the line
    //    places what the generators answered, and returns the source if
    //    one of them has enough. It has no runner before there is a call
    //    to make.
    await startLine(addLine(pipeline, pipeline.stations));
    if (isStopped()) return;

    // 4. The simple cases, which never have a runner: the pipeline is done
    //    already, as after a `take(0)`, or the source has no items, and
    //    the generators get the end.
    settle(pipeline);
    if (pipeline.lines.length === 0) return end(pipeline);
    pipeline.arrived = first;
  } catch (error) {
    return stop(pipeline, error);
  } finally {
    pipeline.isBeginning = false;
  }
  pipeline.changed.resolve();
}

/** The one loop: each time something has changed, all that can be done. */
async function loop(pipeline: IPipeline) {
  while (!pipeline.isFinished) {
    await pipeline.changed.promise;
    pipeline.changed = Promise.withResolvers();
    takeTurns(pipeline);
  }
}

function takeTurns(pipeline: IPipeline) {
  try {
    if (pipeline.isFinished) return;
    pipeline.signal.throwIfAborted();
    // What it finds meanwhile is acted on once the first read is set up.
    if (pipeline.isBeginning || pipeline.started === 0) return;
    // Each line does what needs no call, the furthest down first, and wakes
    // a runner for a call there is to make.
    for (const line of pipeline.lines) goOn(line);
    while (true) {
      settle(pipeline);
      const line = pipeline.given ? undefined : pipeline.ready[0];
      const output = line && outputOfLine(line);
      if (output && "error" in output) throw output.error;
      if (output && pipeline.reading) {
        pipeline.given = line;
        pipeline.reading.resolve({ done: false, value: output.data });
        pipeline.reading = undefined;
        continue;
      }
      // Every line has returned.
      if (pipeline.lines.length === 0) return end(pipeline);
      const taking = taker(pipeline);
      const { arrived } = pipeline;
      if (arrived && taking) {
        if (arrived.done) pipeline.hasEnded = true;
        else pipeline.arrived = undefined;
        giveItem(taking, arrived);
      } else if (!arrived && taking && !pipeline.isSourceBusy) {
        pipeline.isSourceBusy = true;
        readSource(pipeline).then(
          (input) => {
            pipeline.isSourceBusy = false;
            pipeline.arrived = input;
            pipeline.changed.resolve();
          },
          (error: unknown) => stop(pipeline, error),
        );
      } else return;
    }
  } catch (error) {
    stop(pipeline, error);
  }
}
