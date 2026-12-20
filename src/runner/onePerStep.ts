// A "one-per-step" pipeline: each operator has one generator, and the items
// go through them like through an assembly line, up to `concurrent` at once.
//
// The pipeline is one array of steps. The first one is the source, and then
// comes each operator's generator. A step has what it said last: it wants an
// item (READ), it holds one for the next step (WRITE), or it is done. With
// nothing, it is in a call. One loop moves the items: each time something
// has changed it gives a step that wants an item what the step before holds,
// the furthest down first.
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

type IStep = {
  /** Its generator. The first step is the source, which has none. */
  operator?: IYieldedOperator<any>;
  /**
   * What it said last. A WRITE has its item, awaited, until the next step
   * takes it. With nothing, the step is in a call.
   */
  result?: IteratorResult<IYieldedHandleNext<unknown>, void>;
  /** It was given an item and hasn't answered: one of `concurrent` calls. */
  isAwaited: boolean;
  /** What it failed with, until every item after it is out. */
  failure?: { error: unknown };
};

export type IOnePerStep = {
  concurrent: number;
  signal: AbortSignal;
  runOperators: IRunOperator<any>[];
  /** The source, and from the first read on each operator's generator. */
  steps: IStep[];
  /** The source's iterator, which was opened before the pipeline was made. */
  source: Iterator<unknown> | AsyncIterator<unknown>;
  isSourceOpen: boolean;
  isSourceReading: boolean;
  /** A read of the source hasn't answered. */
  isSourceBusy: boolean;
  /** Resolved by whoever changes something. The loop awaits it. */
  changed: PromiseWithResolvers<void>;
  /** The `next()` that is running. */
  reading?: PromiseWithResolvers<IteratorResult<unknown, undefined>>;
  /** The reader has the last step's item, which it holds until the next read. */
  isGiven: boolean;
  /** An error from between two calls of `next()`. The later one gives it. */
  failure?: { error: unknown };
  /** The calls of `next()` and `return()`, which run one at a time. */
  running: Promise<unknown>;
  /** The first read has started the generators, and each has answered. */
  isSpawned: boolean;
  isFinished: boolean;
  onAbort: () => void;
};

const ended = { done: true, value: undefined } as const;

/** The data of a pipeline over an open source, with its loop waiting. */
export function startOnePerStep(
  options: Pick<
    IOnePerStep,
    "source" | "concurrent" | "signal" | "runOperators"
  >,
): IOnePerStep {
  const pipeline: IOnePerStep = {
    ...options,
    steps: [{ isAwaited: false }],
    isSourceOpen: true,
    isSourceReading: false,
    isSourceBusy: false,
    changed: Promise.withResolvers(),
    isGiven: false,
    running: Promise.resolve(),
    isSpawned: false,
    isFinished: false,
    onAbort: () => pipeline.changed.resolve(),
  };
  pipeline.signal.addEventListener("abort", pipeline.onAbort);
  void loop(pipeline);
  return pipeline;
}

/**
 * Starts every operator's generator, at the first read, each up to what it
 * says first. One that returns at once, as `take(0)` does, closes the source
 * there (`finish`), so nothing is read.
 */
async function spawn(pipeline: IOnePerStep) {
  const operators = pipeline.runOperators.map((run) => run());
  pipeline.steps.push(
    ...operators.map((operator) => ({ operator, isAwaited: false })),
  );
  await Promise.all(
    operators.map((operator, index) =>
      call(pipeline, index + 1, operator.next()),
    ),
  );
  pipeline.isSpawned = true;
  pipeline.changed.resolve();
}

// --- What a step said last ---

const messageOf = ({ result }: IStep) =>
  result?.done ? undefined : result?.value;
const wantsItem = (step: IStep) => messageOf(step)?.type === "READ";
const writtenBy = (step: IStep) => {
  const message = messageOf(step);
  return message?.type === "WRITE" ? message : undefined;
};
const isDone = (step: IStep) => !!step.result?.done;
/** It is in a call, or holds what it wrote or failed with. */
const hasItem = (step: IStep) => !!step.operator && !wantsItem(step);

// --- A call ---

/**
 * Keeps what step `index`'s generator answers. One that was closed meanwhile
 * is nobody's.
 */
async function call(
  pipeline: IOnePerStep,
  index: number,
  answering: Promise<IteratorResult<IYieldedHandleNext<unknown>, void>>,
) {
  const step = pipeline.steps[index]!;
  const operator = step.operator!;
  const isDropped = () => pipeline.isFinished || step.operator !== operator;
  step.result = undefined;
  try {
    const answer = await answering;
    if (isDropped()) return ignoreWritten(answer);
    // Optional, for a bare `yield`.
    const message = answer.value;
    if (answer.done) finish(pipeline, index);
    else if (message?.type === "READ") step.result = answer;
    else if (message?.type === "WRITE") {
      // A Promise is awaited here, so the next step never reads one.
      const data = isPromiseLike(message.data)
        ? await message.data
        : message.data;
      if (isDropped()) return;
      step.result = { done: false, value: { type: "WRITE", data } };
    } else throw unexpectedMessage(message);
  } catch (error) {
    if (isDropped()) return;
    step.failure = { error };
    void fail(operator, error);
    closeBefore(pipeline, index);
  } finally {
    // Also for one that was closed meanwhile: its callback ran until now,
    // so the calls at once never exceed `concurrent`.
    step.isAwaited = false;
    pipeline.changed.resolve();
  }
}

/** Drops what the steps before `index` have: nobody gets to it. */
function closeBefore(pipeline: IOnePerStep, index: number) {
  const [source, ...operators] = pipeline.steps.slice(0, index);
  for (const step of operators.reverse()) {
    if (step.operator) void close(step.operator);
    step.operator = undefined;
    step.failure = undefined;
    step.result = ended;
  }
  // The source stays open until its pipeline needs no more of it.
  if (source && !isDone(source)) source.result = undefined;
}

/** Step `index` has returned, so nothing before it is needed, nor the source. */
function finish(pipeline: IOnePerStep, index: number) {
  const step = pipeline.steps[index]!;
  step.operator = undefined;
  closeBefore(pipeline, index);
  // At once, before any later callback runs.
  const closing = closeSource(pipeline);
  // It is done only after that.
  if (!closing) return void (step.result = ended);
  closing
    .then(
      () => void (step.result = ended),
      (error: unknown) => void (step.failure = { error }),
    )
    .then(() => pipeline.changed.resolve());
}

// --- Between two steps ---

/** Step `index` can be given an item now. */
const takes = ({ steps, concurrent }: IOnePerStep, index: number) => {
  if (!wantsItem(steps[index]!)) return false;
  if (steps.filter((step) => step.isAwaited).length >= concurrent) return false;
  // An item of the source is one more for the pipeline to hold.
  return index > 1 || steps.filter(hasItem).length < concurrent;
};

/** Takes what step `index` holds, and its generator goes on. */
function takeFrom(pipeline: IOnePerStep, index: number) {
  const step = pipeline.steps[index]!;
  const { data } = writtenBy(step)!;
  step.result = undefined;
  // The source is read again only when its item has a place (`readMore`).
  if (step.operator) void call(pipeline, index, step.operator.next());
  return data;
}

/** Does one thing, the furthest down that can be done. Gives whether it did. */
function takeTurn(pipeline: IOnePerStep): boolean {
  const { steps } = pipeline;
  for (let index = steps.length - 1; index > 0; index--) {
    const step = steps[index]!;
    const before = steps[index - 1]!;
    if (writtenBy(before) && takes(pipeline, index)) {
      // One of the `concurrent` calls at once.
      step.isAwaited = true;
      const item = takeFrom(pipeline, index - 1);
      void call(pipeline, index, step.operator!.next(item));
      return true;
    }
    if (wantsItem(step) && isDone(before)) {
      // A return(), so a `finally` block can give what it holds.
      void call(pipeline, index, step.operator!.return());
      return true;
    }
  }
  return false;
}

/** Reads the source when the first operator can take its item. */
function readMore(pipeline: IOnePerStep) {
  const { steps } = pipeline;
  const source = steps[0]!;
  if (source.result || pipeline.isSourceBusy) return;
  // After a failure nothing new is begun.
  if (steps.some((step) => step.failure) || !takes(pipeline, 1)) return;
  pipeline.isSourceBusy = true;
  readSource(pipeline).then(
    (item) => {
      pipeline.isSourceBusy = false;
      source.result = item.done
        ? ended
        : { done: false, value: { type: "WRITE", data: item.value } };
      pipeline.changed.resolve();
    },
    (error: unknown) => stop(pipeline, error),
  );
}

/** Gives the reader the last step's item, or a failure whose turn it is. */
function giveReader(pipeline: IOnePerStep) {
  const { steps, reading } = pipeline;
  const last = steps.at(-1)!;
  if (pipeline.isGiven || isDone(last)) return;
  const written = writtenBy(last);
  if (written && reading) {
    pipeline.isGiven = true;
    pipeline.reading = undefined;
    reading.resolve({ done: false, value: written.data });
  }
  if (written) return;
  // An error waits until every item after it is out.
  const at = steps.findIndex((step) => step.failure);
  if (at !== -1 && !steps.slice(at + 1).some(hasItem)) {
    throw steps[at]!.failure!.error;
  }
}

// --- The loop ---

async function loop(pipeline: IOnePerStep) {
  while (!pipeline.isFinished) {
    await pipeline.changed.promise;
    pipeline.changed = Promise.withResolvers();
    if (pipeline.isFinished) return;
    try {
      pipeline.signal.throwIfAborted();
      if (pipeline.isSpawned) goOn(pipeline);
    } catch (error) {
      stop(pipeline, error);
    }
  }
}

/** All there is to do now that something has changed. */
function goOn(pipeline: IOnePerStep) {
  while (takeTurn(pipeline));
  giveReader(pipeline);
  if (isDone(pipeline.steps.at(-1)!)) return end(pipeline);
  readMore(pipeline);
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
  const done = () => pipeline.reading?.resolve(ended);
  const closing = closeSource(pipeline);
  if (closing) closing.then(done, (error) => reject(pipeline, error));
  else done();
}

/** The pipeline has failed, or its signal has aborted. */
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
  if (pipeline.isFinished) return ended;
  // The item the reader had is taken only now.
  if (pipeline.isGiven) {
    pipeline.isGiven = false;
    takeFrom(pipeline, pipeline.steps.length - 1);
  }
  const reading = Promise.withResolvers<IteratorResult<unknown, undefined>>();
  pipeline.reading = reading;
  // Only now, so that nothing is begun before it's asked for. With the
  // source alone, no generator is started yet.
  if (pipeline.steps.length > 1) pipeline.changed.resolve();
  else spawn(pipeline).catch((error: unknown) => stop(pipeline, error));
  return reading.promise;
}

async function closeAll(
  pipeline: IOnePerStep,
): Promise<IteratorResult<unknown, undefined>> {
  finished(pipeline);
  closeBefore(pipeline, pipeline.steps.length);
  await closeSource(pipeline);
  return ended;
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
