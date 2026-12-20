// A pipeline in the order "one-per-step", by itself: each operator has one
// generator, so it has one item at a time, and the items go from operator to
// operator as on an assembly line. Up to `concurrent` of them are in work at
// once, each in its own operator, and none overtakes another.
//
// It is data (`IOnePerStep`) with functions over it, and one loop: each time
// something has changed, `takeTurns` does all that can be done, the step
// furthest down first.
import { ignoreError } from "../utils/ignoreError.ts";
import { isPromiseLike } from "../utils/isPromiseLike.ts";
import {
  close,
  fail,
  ignoreWritten,
  unexpectedMessage,
  type IRunOperator,
  type IYieldedHandleNext,
  type IYieldedOperator,
} from "./protocol.ts";
import { closeSource, readSource } from "./source.ts";

type IResult = { data: unknown } | { error: unknown };

/** One operator of the pipeline, with its one generator. */
type IStep = {
  run: IRunOperator<any>;
  /** Its generator, from the first read until it has returned or is closed. */
  operator?: IYieldedOperator<any>;
  /** Its generator wants an item. */
  isIdle: boolean;
  /** What it wrote, until the next step takes it, or what it failed with. */
  result?: IResult;
  /** It has returned, but isn't done before the source is closed. */
  isClosing: boolean;
  /** It was closed, because nobody gets to what it has. */
  isClosed: boolean;
  /** The error of closing the source. */
  failure?: { error: unknown };
};

export type IOnePerStep = {
  concurrent: number;
  signal: AbortSignal;
  steps: IStep[];
  /** The source's iterator, which was opened before the pipeline was made. */
  source: Iterator<unknown> | AsyncIterator<unknown>;
  isSourceOpen: boolean;
  isSourceReading: boolean;
  isSourceBusy: boolean;
  /** Its end was given to the first step. */
  hasSourceEnded: boolean;
  /** An item of the source, or its end, until the first step takes it. */
  arrived?: IteratorResult<unknown, undefined>;
  /** Resolved by whoever changes something. The loop awaits it. */
  changed: PromiseWithResolvers<void>;
  /** The generators that were given an item and haven't answered. */
  awaited: Set<IYieldedOperator<any>>;
  /** The `next()` that is running. */
  reading?: PromiseWithResolvers<IteratorResult<unknown, undefined>>;
  /** The reader has the last step's item, which it holds until the next read. */
  isGiven: boolean;
  /** An error from between two calls of `next()`. The later one gives it. */
  failure?: { error: unknown };
  /** The calls of `next()` and `return()`, which run one at a time. */
  running: Promise<unknown>;
  /** The first read has started it. */
  isStarted: boolean;
  /** Every generator is started. */
  isBegun: boolean;
  isFinished: boolean;
  onAbort: () => void;
};

/** The data of a pipeline over an open source, with its loop waiting. */
export function startOnePerStep(
  options: Pick<IOnePerStep, "source" | "concurrent" | "signal"> & {
    runOperators: IRunOperator<any>[];
  },
): IOnePerStep {
  const { runOperators, ...rest } = options;
  const pipeline: IOnePerStep = {
    ...rest,
    steps: runOperators.map((run) => ({
      run,
      isIdle: false,
      isClosing: false,
      isClosed: false,
    })),
    isSourceOpen: true,
    isSourceReading: false,
    isSourceBusy: false,
    hasSourceEnded: false,
    changed: Promise.withResolvers(),
    awaited: new Set(),
    isGiven: false,
    running: Promise.resolve(),
    isStarted: false,
    isBegun: false,
    isFinished: false,
    onAbort: () => pipeline.changed.resolve(),
  };
  pipeline.signal.addEventListener("abort", pipeline.onAbort);
  void loop(pipeline);
  return pipeline;
}

// --- The steps ---

const hasItem = (step: IStep) => !!step.operator && !step.isIdle;
const outputOf = ({ result }: IStep) =>
  result && "data" in result ? result : undefined;
const failureOf = (step: IStep) => {
  if (step.isClosed) return undefined;
  if (step.failure) return step.failure;
  return step.result && "error" in step.result ? step.result : undefined;
};
const isDone = (step: IStep) =>
  step.isClosed || (!step.operator && !step.isClosing && !step.failure);
/** No more items come to step `index`. */
const hasEnded = ({ steps, hasSourceEnded }: IOnePerStep, index: number) =>
  index === 0 ? hasSourceEnded : isDone(steps[index - 1]!);

/** Drops what the steps before `index` have: nobody gets to it. */
function closeBefore(pipeline: IOnePerStep, index: number) {
  pipeline.arrived = undefined;
  for (const step of pipeline.steps.slice(0, index).reverse()) {
    if (step.operator) void close(step.operator);
    step.operator = undefined;
    step.result = undefined;
    step.isIdle = false;
    step.isClosed = true;
  }
}

/** Step `index` has returned, so nothing before it is needed, nor the source. */
function finish(pipeline: IOnePerStep, index: number) {
  const step = pipeline.steps[index]!;
  step.operator = undefined;
  closeBefore(pipeline, index);
  // At once, before any later callback runs.
  const closing = closeSource(pipeline);
  if (!closing) return;
  // It is done only after that.
  step.isClosing = true;
  closing
    .then(
      () => void (step.isClosing = false),
      (error: unknown) => void (step.failure = { error }),
    )
    .then(() => pipeline.changed.resolve());
}

/**
 * Calls step `index`'s generator, and notes what it answers. One that was
 * closed meanwhile is nobody's.
 */
async function call(
  pipeline: IOnePerStep,
  index: number,
  ask: (
    operator: IYieldedOperator<any>,
  ) => Promise<IteratorResult<IYieldedHandleNext<unknown>, void>>,
) {
  const step = pipeline.steps[index]!;
  const operator = step.operator!;
  const isDropped = () => pipeline.isFinished || step.operator !== operator;
  step.isIdle = false;
  try {
    const answer = await ask(operator);
    if (isDropped()) return ignoreWritten(answer);
    // Optional, for a bare `yield`.
    const message = answer.value;
    if (answer.done) finish(pipeline, index);
    else if (message?.type === "READ") step.isIdle = true;
    else if (message?.type === "WRITE") {
      // A Promise is awaited here, so the next step never reads one.
      const data = isPromiseLike(message.data)
        ? await message.data
        : message.data;
      if (!isDropped()) step.result = { data };
    } else throw unexpectedMessage(message);
  } catch (error) {
    if (isDropped()) return;
    step.result = { error };
    void fail(operator, error);
    closeBefore(pipeline, index);
  } finally {
    // Also for one that was closed meanwhile: its callback ran until now,
    // so the calls at once never exceed `concurrent`.
    pipeline.awaited.delete(operator);
    pipeline.changed.resolve();
  }
}

/** Takes what step `index` wrote, and it goes on. */
function takeFrom(pipeline: IOnePerStep, index: number) {
  const step = pipeline.steps[index]!;
  const { data } = step.result as { data: unknown };
  step.result = undefined;
  void call(pipeline, index, (operator) => operator.next());
  return data;
}

/** Gives step `index` an item: one of the `concurrent` calls at once. */
function give(pipeline: IOnePerStep, index: number, value: unknown) {
  pipeline.awaited.add(pipeline.steps[index]!.operator!);
  void call(pipeline, index, (operator) => operator.next(value));
}

const takesItem = (pipeline: IOnePerStep, index: number) => {
  const { steps, awaited, concurrent } = pipeline;
  if (!steps[index]!.isIdle || awaited.size >= concurrent) return false;
  // An item of the source is one more for the pipeline to hold.
  return index > 0 || steps.filter(hasItem).length < concurrent;
};

/** Does one thing, the furthest down that can be done. Gives whether it did. */
function takeTurn(pipeline: IOnePerStep): boolean {
  const { steps } = pipeline;
  for (let index = steps.length - 1; index >= 0; index--) {
    const step = steps[index]!;
    if (
      index + 1 < steps.length &&
      outputOf(step) &&
      takesItem(pipeline, index + 1)
    ) {
      give(pipeline, index + 1, takeFrom(pipeline, index));
      return true;
    }
    if (step.isIdle && hasEnded(pipeline, index)) {
      // A return(), so a `finally` block can give what it holds.
      void call(pipeline, index, (operator) => operator.return());
      return true;
    }
  }
  const { arrived } = pipeline;
  if (!arrived || !takesItem(pipeline, 0)) return false;
  pipeline.arrived = undefined;
  if (arrived.done) pipeline.hasSourceEnded = true;
  else give(pipeline, 0, arrived.value);
  return true;
}

/** The item that goes out next, if it is ready, or the error instead. */
function outputOfPipeline({ steps }: IOnePerStep): IResult | undefined {
  const last = steps.at(-1)!;
  const output = outputOf(last);
  if (output || isDone(last)) return output;
  const at = steps.findIndex(failureOf);
  // An error waits until every item before it is out.
  if (at === -1 || steps.slice(at + 1).some(hasItem)) return undefined;
  return failureOf(steps[at]!);
}

// --- The loop ---

/**
 * The first read starts a generator of each operator, the last operator's
 * first, each up to its first message. One that returns at once, as
 * `take(0)` does, or fails, needs no item: nothing before it is started,
 * and the source is never read.
 */
async function begin(pipeline: IOnePerStep) {
  for (const [index, step] of [...pipeline.steps.entries()].reverse()) {
    if (step.isClosed) break;
    step.operator = step.run();
    await call(pipeline, index, (operator) => operator.next());
    if (pipeline.isFinished) return;
  }
  pipeline.isBegun = true;
  pipeline.changed.resolve();
}

async function loop(pipeline: IOnePerStep) {
  while (!pipeline.isFinished) {
    await pipeline.changed.promise;
    pipeline.changed = Promise.withResolvers();
    takeTurns(pipeline);
  }
}

function takeTurns(pipeline: IOnePerStep) {
  try {
    if (pipeline.isFinished) return;
    pipeline.signal.throwIfAborted();
    if (!pipeline.isBegun) return;
    while (takeTurn(pipeline));
    const output = pipeline.isGiven ? undefined : outputOfPipeline(pipeline);
    if (output && "error" in output) throw output.error;
    if (output && pipeline.reading) {
      pipeline.isGiven = true;
      pipeline.reading.resolve({ done: false, value: output.data });
      pipeline.reading = undefined;
    }
    if (isDone(pipeline.steps.at(-1)!)) return end(pipeline);
    const { arrived, isSourceBusy, hasSourceEnded, steps } = pipeline;
    if (arrived || isSourceBusy || hasSourceEnded) return;
    // After a failure nothing new is begun.
    if (steps.some(failureOf) || !takesItem(pipeline, 0)) return;
    pipeline.isSourceBusy = true;
    readSource(pipeline).then(
      (input) => {
        pipeline.isSourceBusy = false;
        pipeline.arrived = input;
        pipeline.changed.resolve();
      },
      (error: unknown) => stop(pipeline, error),
    );
  } catch (error) {
    stop(pipeline, error);
  }
}

// --- The reader ---

const finished = (pipeline: IOnePerStep) => {
  pipeline.isFinished = true;
  // Or a signal that lives on would keep the pipeline.
  pipeline.signal.removeEventListener("abort", pipeline.onAbort);
  // The loop ends.
  pipeline.changed.resolve();
};
/** The reader gets `error`, with its next `next()` if none is running. */
const reject = (pipeline: IOnePerStep, error: unknown) => {
  if (pipeline.reading) pipeline.reading.reject(error);
  else pipeline.failure = { error };
};
/** Every operator has returned. */
function end(pipeline: IOnePerStep) {
  finished(pipeline);
  const done = () =>
    pipeline.reading?.resolve({ done: true, value: undefined });
  const closing = closeSource(pipeline);
  if (closing) closing.then(done, (error) => reject(pipeline, error));
  else done();
}
function stop(pipeline: IOnePerStep, error: unknown) {
  if (pipeline.isFinished) return;
  finished(pipeline);
  // The last operator's generator first.
  for (const { operator } of pipeline.steps.toReversed()) {
    if (operator) void fail(operator, error);
  }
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

async function next(
  pipeline: IOnePerStep,
): Promise<IteratorResult<unknown, undefined>> {
  if (pipeline.failure) {
    const { error } = pipeline.failure;
    pipeline.failure = undefined;
    throw error;
  }
  pipeline.signal.throwIfAborted();
  if (pipeline.isFinished) return { done: true, value: undefined };
  // The item the reader had is taken only now.
  if (pipeline.isGiven) {
    pipeline.isGiven = false;
    takeFrom(pipeline, pipeline.steps.length - 1);
  }
  pipeline.reading = Promise.withResolvers();
  // Only now, so that nothing is begun before it's asked for.
  if (pipeline.isStarted) pipeline.changed.resolve();
  else void begin(pipeline).catch((error: unknown) => stop(pipeline, error));
  pipeline.isStarted = true;
  return pipeline.reading.promise;
}

async function closeAll(
  pipeline: IOnePerStep,
): Promise<IteratorResult<unknown, undefined>> {
  finished(pipeline);
  closeBefore(pipeline, pipeline.steps.length);
  await closeSource(pipeline);
  return { done: true, value: undefined };
}

/** One call runs at a time, in the order they were made. */
function inTurn(
  pipeline: IOnePerStep,
  turn: (pipeline: IOnePerStep) => Promise<IteratorResult<unknown, undefined>>,
) {
  const result = pipeline.running.then(() => turn(pipeline));
  pipeline.running = result.catch(ignoreError);
  return result;
}

export const nextOnePerStep = (pipeline: IOnePerStep) => inTurn(pipeline, next);
export const returnOnePerStep = (pipeline: IOnePerStep) =>
  inTurn(pipeline, closeAll);
