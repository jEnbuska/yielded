// A pipeline with one item at a time, by itself: the count of 1 that a
// pipeline has unless `concurrent` says otherwise.
//
// The first read starts every operator's generator (`spawn`), and each says
// what it needs first. From then on one runner does what they say (`walk`):
// a read sends it to the last one, one that needs an item sends it back to
// the one before, down to the source, and what one writes takes it forward
// again. Nothing else happens meanwhile, so there is nothing to count, to
// order or to wait for.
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

export type IOneAtATime = {
  signal: AbortSignal;
  runOperators: IRunOperator<any>[];
  /** A generator of each operator, from the first read on. */
  operators: IYieldedOperator<any>[];
  /** What each one said last, which the runner has yet to do. */
  answers: IteratorResult<IYieldedHandleNext<unknown>, void>[];
  isSpawned: boolean;
  /** The source's iterator, which was opened before the pipeline was made. */
  source: Iterator<unknown> | AsyncIterator<unknown>;
  isSourceOpen: boolean;
  isSourceReading: boolean;
  /** The `next()` that is running. */
  reading?: PromiseWithResolvers<IteratorResult<unknown, undefined>>;
  /** The calls of `next()` and `return()`, which run one at a time. */
  running: Promise<unknown>;
  isFinished: boolean;
  onAbort: () => void;
};

const done: IteratorResult<unknown, undefined> = {
  done: true,
  value: undefined,
};

/** The data of a pipeline over an open source. Nothing runs before a read. */
export function startOneAtATime(
  options: Pick<IOneAtATime, "source" | "signal" | "runOperators">,
): IOneAtATime {
  const pipeline: IOneAtATime = {
    ...options,
    operators: [],
    answers: [],
    isSpawned: false,
    isSourceOpen: true,
    isSourceReading: false,
    running: Promise.resolve(),
    isFinished: false,
    onAbort: () => stop(pipeline, pipeline.signal.reason),
  };
  pipeline.signal.addEventListener("abort", pipeline.onAbort);
  return pipeline;
}

/**
 * Starts every operator's generator, at the first read. If one has returned
 * at once, as `take(0)` does, there is no work: nothing is read.
 */
async function spawn(pipeline: IOneAtATime) {
  pipeline.isSpawned = true;
  const operators = pipeline.runOperators.map((run) => run());
  pipeline.operators = operators;
  pipeline.answers = await Promise.all(
    operators.map((operator) => operator.next()),
  );
  const hasWork = pipeline.answers.every((answer) => !answer.done);
  if (!hasWork) await closeAll(pipeline);
}

/** Nobody needs what the generators and the source still have. */
async function closeAll(
  pipeline: IOneAtATime,
): Promise<IteratorResult<unknown, undefined>> {
  if (pipeline.isFinished) return done;
  finished(pipeline);
  await Promise.all([closeSource(pipeline), ...pipeline.operators.map(close)]);
  return done;
}

/** Keeps what an operator answers. One that has returned ends all before it. */
async function ask(
  pipeline: IOneAtATime,
  at: number,
  answer: Promise<IteratorResult<IYieldedHandleNext<unknown>, void>>,
) {
  pipeline.answers[at] = await answer;
  // Aborted meanwhile: what it answered is nobody's.
  if (pipeline.isFinished) return ignoreWritten(pipeline.answers[at]);
  if (!pipeline.answers[at].done) return;
  for (const operator of pipeline.operators.slice(0, at)) void close(operator);
  // At once, before any later callback runs.
  await closeSource(pipeline);
}

/**
 * One runner does what the operators say, until the last one writes an item
 * or has returned.
 */
async function walk(
  pipeline: IOneAtATime,
): Promise<IteratorResult<unknown, undefined>> {
  const { operators, answers } = pipeline;
  const last = operators.length - 1;
  let at = last;
  while (!pipeline.isFinished) {
    const operator = operators[at]!;
    const answer = answers[at]!;
    // Optional, for a bare `yield`.
    const message = answer.value;
    if (answer.done) {
      if (at === last) return done;
      // The next one is told the end, since this one gives nothing more.
      at++;
    } else if (message?.type === "READ" && at > 0 && !answers[at - 1]!.done) {
      // The one before has to write it.
      at--;
    } else if (message?.type === "READ") {
      const input =
        at === 0 && pipeline.isSourceOpen ? await readSource(pipeline) : done;
      // A return() at the end, so a `finally` block can give what it holds.
      const answering = input.done
        ? operator.return()
        : operator.next(input.value);
      await ask(pipeline, at, answering);
    } else if (message?.type === "WRITE") {
      // A Promise is awaited here, so the next operator never reads one.
      const value = isPromiseLike(message.data)
        ? await message.data
        : message.data;
      // It says what it needs next before its item is used.
      await ask(pipeline, at, operator.next());
      if (at === last) return { done: false, value };
      at++;
      await ask(pipeline, at, operators[at]!.next(value));
    } else throw unexpectedMessage(message);
  }
  return done;
}

// --- The reader ---

const finished = (pipeline: IOneAtATime) => {
  pipeline.isFinished = true;
  // Or a signal that lives on would keep the pipeline.
  pipeline.signal.removeEventListener("abort", pipeline.onAbort);
};

/** The pipeline has failed, or its signal has aborted. */
function stop(pipeline: IOneAtATime, error: unknown) {
  if (pipeline.isFinished) return;
  finished(pipeline);
  // The last operator's generator first.
  for (const operator of pipeline.operators.toReversed()) {
    void fail(operator, error);
  }
  const closing = closeSource(pipeline);
  const report = () => pipeline.reading?.reject(error);
  // `error` is the one to report, also if closing fails. After an abort
  // nothing waits for the source, which may never close.
  if (closing && !pipeline.signal.aborted) {
    return void closing.then(report, report);
  }
  closing?.catch(ignoreError);
  report();
}

async function read(pipeline: IOneAtATime) {
  if (!pipeline.isSpawned) await spawn(pipeline);
  return walk(pipeline);
}

async function next(
  pipeline: IOneAtATime,
): Promise<IteratorResult<unknown, undefined>> {
  // One that was aborted before its first read still closes its source.
  if (pipeline.signal.aborted) stop(pipeline, pipeline.signal.reason);
  pipeline.signal.throwIfAborted();
  if (pipeline.isFinished) return done;
  const reading = Promise.withResolvers<IteratorResult<unknown, undefined>>();
  pipeline.reading = reading;
  read(pipeline).then(
    (result) => {
      if (result.done) finished(pipeline);
      reading.resolve(result);
    },
    (error: unknown) => stop(pipeline, error),
  );
  return reading.promise;
}

/** One call runs at a time, in the order they were made. */
function inTurn(
  pipeline: IOneAtATime,
  turn: (pipeline: IOneAtATime) => Promise<IteratorResult<unknown, undefined>>,
) {
  const result = pipeline.running.then(() => turn(pipeline));
  pipeline.running = result.catch(ignoreError);
  return result;
}

export const nextOneAtATime = (pipeline: IOneAtATime) => inTurn(pipeline, next);
export const returnOneAtATime = (pipeline: IOneAtATime) =>
  inTurn(pipeline, closeAll);
