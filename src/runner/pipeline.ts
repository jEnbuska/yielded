// A pipeline: its source, its signal, its lines of operators and its reader.
// `createPipeline` makes the data (`IPipeline` in state.ts), and everything
// else here is a function over it.
import { ignoreError } from "../utils/ignoreError.ts";
import {
  closeLine,
  failLine,
  giveItem,
  goOn,
  hasLineFailed,
  isLineDone,
  outputOfLine,
  startLine,
  takeItem,
  wantsItem,
} from "./line.ts";
import {
  nextOnePerStep,
  returnOnePerStep,
  startOnePerStep,
} from "./onePerStep.ts";
import { splitOptions } from "./options.ts";
import type { ICreateOperator } from "./protocol.ts";
import { pipelineMethods } from "./result.ts";
import {
  assertIsSource,
  closeSource,
  isIterator,
  openSource,
  readSource,
} from "./source.ts";
import {
  createLine,
  createStation,
  failGenerators,
  startGenerators,
  type ILine,
  type IPipeline,
  type IStation,
} from "./state.ts";
import { describe } from "../utils/describe.ts";
import type {
  IYieldedOptions,
  IYieldedPipeline,
  IYieldedSource,
} from "../types.ts";

/**
 * The pipeline. Nothing runs before the first `next()`, which begins it
 * (`begin`): a generator of each operator is started, the source's first
 * item is read, and only then comes what depends on the order and on
 * `concurrent`. From there on one loop (`loop`) does all there is to do each
 * time something has changed (`takeTurns`): it gives the reader an item that
 * is ready, and a line an item of the source when it takes one. With one
 * item at a time, the next one is begun only when it's asked for.
 */
export function createPipeline(
  source: IYieldedSource,
  ...rest: (ICreateOperator<any> | IYieldedOptions)[]
): IYieldedPipeline<unknown> {
  assertIsSource(source);
  const { operators, concurrent, order, signal } = splitOptions(rest);

  const [runOperators, error] = tryCatch(() =>
    operators.map((operator) => {
      const run = operator({ order, signal });
      if (typeof run === "function") return run;
      throw new TypeError(
        `An operator must return a function that starts its generator, but got ${describe(run)}`,
      );
    }),
  );
  if (error) {
    closeIterableSource(source);
    throw error;
  }

  // One generator for each operator has a pipeline of its own.
  if (order === "one-per-step") {
    const steps = startOnePerStep({
      source: openSource(source),
      runOperators,
      concurrent,
      signal,
    });
    return Object.assign(Object.create(pipelineMethods), {
      next: () => nextOnePerStep(steps),
      return: () => returnOnePerStep(steps),
    });
  }

  // The source is opened here, when `Yielded` is called.
  const pipeline = startPipeline({
    source: openSource(source),
    stations: runOperators.map(createStation),
    concurrent,
    order,
    signal,
  });

  // Its own `next` and `return`, with the resolvers behind them.
  return Object.assign(Object.create(pipelineMethods), {
    next: () => inTurn(pipeline, next),
    return: () => inTurn(pipeline, close),
  });
}

/** The data of a pipeline over an open source, with its loop waiting. */
function startPipeline(
  options: Pick<
    IPipeline,
    "source" | "stations" | "concurrent" | "order" | "signal"
  >,
): IPipeline {
  const pipeline: IPipeline = {
    ...options,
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
    onAbort: () => pipeline.changed.resolve(),
  };
  pipeline.signal.addEventListener("abort", pipeline.onAbort);
  void loop(pipeline);
  return pipeline;
}

/**
 * The first read begins the pipeline. Nothing has run before it, and
 * `pipeline.reading` is the read that waits for what this finds.
 */
async function begin(pipeline: IPipeline) {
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

// --- The lines ---
//
// An ordered pipeline has one line with `concurrent` runners, where no item
// overtakes another. An "unordered" one has up to `concurrent` lines of one
// runner each, with their own generators: none waits for another, so they
// overtake each other, and what is ready goes out.

const maxLines = ({ order, concurrent }: IPipeline) =>
  order === "unordered" ? concurrent : 1;

/** A line over `stations`, whose generators are started. */
function addLine(pipeline: IPipeline, stations: IStation[]) {
  const { order, concurrent } = pipeline;
  const isOrdered = order !== "unordered";
  const line = createLine({
    stations,
    concurrent: isOrdered ? concurrent : 1,
    copies: order === "many-per-step" ? concurrent : 1,
    // Each line of an "unordered" one has items of its own left. The source
    // is closed when all of them are done.
    closesSource: isOrdered,
    pipeline,
  });
  pipeline.lines.push(line);
  pipeline.starting.push(line);
  pipeline.started++;
  return line;
}
/**
 * Each line after the first has its own generators, which are started as
 * the first one's were.
 */
async function addAnother(pipeline: IPipeline) {
  const own = pipeline.stations.map(({ run }) => createStation(run));
  const line = addLine(pipeline, own);
  const isStopped = () => !pipeline.lines.includes(line);
  await startGenerators(own, isStopped);
  if (!isStopped()) await startLine(line);
}

/** A line that takes an item now, unless one has failed. */
const taker = (pipeline: IPipeline) =>
  pipeline.hasFailed ? undefined : pipeline.lines.find(wantsItem);
const leave = (pipeline: IPipeline, leaving: (line: ILine) => boolean) => {
  pipeline.lines = pipeline.lines.filter((line) => !leaving(line));
};

/** Finds out what a line has since the pipeline last looked. */
function place(pipeline: IPipeline, line: ILine) {
  const { ready } = pipeline;
  if (hasLineFailed(line) && !pipeline.hasFailed) {
    // Its error goes out after what is ready, and nothing else is begun.
    pipeline.hasFailed = true;
    const stays = (other: ILine) => other === line || ready.includes(other);
    for (const other of pipeline.lines) if (!stays(other)) closeLine(other);
    leave(pipeline, (other) => !stays(other));
  }
  if (outputOfLine(line) && !ready.includes(line)) ready.push(line);
  if (hasLineFailed(line) || !isLineDone(line)) return;
  leave(pipeline, (other) => other === line);
  // An operator in it has returned by itself, so it needs no new item.
  // The lines that have one go on.
  if (pipeline.hasEnded) return;
  pipeline.hasEnded = true;
  const spare = pipeline.lines.filter(
    (other) => wantsItem(other) && !ready.includes(other),
  );
  for (const other of spare) closeLine(other);
  leave(pipeline, (other) => spare.includes(other));
}
/**
 * Looks at every line, and starts another when all of them are busy with
 * an item and nothing waits to go out.
 */
function settle(pipeline: IPipeline) {
  for (const line of [...pipeline.lines]) {
    if (pipeline.lines.includes(line)) place(pipeline, line);
  }
  pipeline.starting = pipeline.starting.filter(
    (line) => pipeline.lines.includes(line) && !wantsItem(line),
  );
  const { hasEnded, hasFailed, started, starting, ready } = pipeline;
  const canStart = !hasEnded && !hasFailed && started < maxLines(pipeline);
  if (canStart && starting.length === 0 && !taker(pipeline) && !ready[0]) {
    void addAnother(pipeline);
  }
}

// --- The reader ---

const finish = (pipeline: IPipeline) => {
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
function end(pipeline: IPipeline) {
  finish(pipeline);
  const done = () =>
    pipeline.reading?.resolve({ done: true, value: undefined });
  const closing = closeSource(pipeline);
  if (closing) closing.then(done, (error) => reject(pipeline, error));
  else done();
}
function stop(pipeline: IPipeline, error: unknown) {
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

/** Throws what the pipeline has failed with since the last read. */
function throwIfFailed(pipeline: IPipeline) {
  if (pipeline.failure) {
    const { error } = pipeline.failure;
    pipeline.failure = undefined;
    throw error;
  }
  pipeline.signal.throwIfAborted();
}

async function next(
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

async function close(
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
function inTurn(
  pipeline: IPipeline,
  call: (pipeline: IPipeline) => Promise<IteratorResult<unknown, undefined>>,
) {
  const result = pipeline.running.then(() => call(pipeline));
  pipeline.running = result.catch(ignoreError);
  return result;
}

function closeIterableSource(source: IYieldedSource) {
  // Nothing is opened yet, but a source that is an iterator was given open.
  if (isIterator(source)) {
    new Promise((settled) => settled(source.return?.())).catch(ignoreError);
  }
}

type Success<T> = readonly [data: T, error: undefined];
type Failure<E> = readonly [data: undefined, error: E];
type Result<T, E extends Error = Error> = Success<T> | Failure<E>;

const toError = (e: unknown): Error =>
  e instanceof Error ? e : new Error(String(e), { cause: e });

function tryCatch(fn: () => never): Failure<Error>;
function tryCatch<T>(fn: () => Promise<T>): Promise<Result<T>>;
function tryCatch<T>(fn: () => T): Result<T>;
function tryCatch<T>(fn: () => T | Promise<T>): Result<T> | Promise<Result<T>> {
  try {
    const value = fn();
    if (value instanceof Promise) {
      return value.then(
        (data): Success<T> => [data, undefined],
        (e): Failure<Error> => [undefined, toError(e)],
      );
    }
    return [value, undefined];
  } catch (e) {
    return [undefined, toError(e)];
  }
}
