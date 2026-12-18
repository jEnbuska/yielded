// A pipeline: its source, its signal, and whose turn it is.
import { startCrew, toCountAndOrder, type ICrew } from "../crews/crew.ts";
import type { IYieldedOptions } from "../types.ts";
import { ignoreError } from "../utils/ignoreError.ts";
import { splitOptions } from "./options.ts";
import type { IOperatorInput } from "./protocol.ts";
import { createResult } from "./result.ts";
import { assertIsAbortSignal, isIterator, openSource } from "./source.ts";

/**
 * The pipeline: a source, a signal, and a crew that takes the items through
 * the operators, up to `concurrent` at a time.
 *
 * `next()` asks for an item, and nothing runs before the first one. From
 * there on `takeTurns` lets one operator go on at a time, always the furthest
 * down that can, and the source is read when nothing else can go on. With one
 * item at a time, the next one is begun only when it's asked for.
 */
export function runPipeline(source: unknown, ...rest: unknown[]): unknown {
  const { operators, options } = splitOptions<IYieldedOptions>(rest);
  // Without one, a signal of its own that nothing aborts: a shared one would
  // hold on to the listener of each pipeline that isn't read to its end.
  const { signal = new AbortController().signal, concurrent } = options ?? {};
  assertIsAbortSignal(signal);
  const [count, order] = toCountAndOrder(concurrent);

  /** The `next()` that is running. */
  let reading: PromiseWithResolvers<IOperatorInput> | undefined;
  /** The reader has the crew's item, which the crew keeps until the next read. */
  let isGiven = false;
  /** An item of the source, until the crew takes it. The end stays. */
  let arrived: IOperatorInput | undefined;
  let isSourceBusy = false;
  let isFinished = false;
  let isScheduled = false;
  /** An error from between two calls of `next()`. The later one gives it. */
  let failure: { error: unknown } | undefined;

  const takeTurns = () => {
    isScheduled = false;
    try {
      while (true) {
        if (isFinished) return;
        signal.throwIfAborted();
        const output = isGiven ? undefined : crew.output();
        if (output && "error" in output) throw output.error;
        if (output && reading) {
          isGiven = true;
          reading.resolve({ done: false, value: output.data });
          reading = undefined;
          continue;
        }
        if (crew.isDone()) return end();
        const turn = crew.nextTurn();
        if (turn) {
          turn.take();
        } else if (arrived && crew.wantsItem()) {
          crew.give(arrived);
          if (!arrived.done) arrived = undefined;
        } else if (!arrived && crew.wantsItem() && !isSourceBusy) {
          isSourceBusy = true;
          readSource().then((input) => {
            isSourceBusy = false;
            arrived = input;
            schedule();
          }, stop);
        } else return;
      }
    } catch (error) {
      stop(error);
    }
  };
  // Not at once: what settles at the same time is then known too, and the
  // furthest down of it goes first.
  const schedule = () => {
    if (isScheduled) return;
    isScheduled = true;
    queueMicrotask(takeTurns);
  };

  const crew = start(source, () =>
    startCrew({
      operators: operators.map((operator) => operator({ signal })),
      count,
      order,
      onReady: schedule,
      onEnough: () => closeSource(),
    }),
  );
  // In this order: a source that is refused throws here, before anything
  // listens.
  const { readSource, closeSource } = openSource(source);
  signal.addEventListener("abort", schedule);

  const finish = () => {
    isFinished = true;
    // Or a signal that lives on would keep the pipeline.
    signal.removeEventListener("abort", schedule);
  };
  /** The reader gets `error`, with its next `next()` if none is running. */
  const reject = (error: unknown) => {
    if (reading) reading.reject(error);
    else failure = { error };
  };
  /** Every operator has returned. */
  const end = () => {
    finish();
    const done = () => reading?.resolve({ done: true, value: undefined });
    const closing = closeSource();
    if (closing) closing.then(done, reject);
    else done();
  };
  const stop = (error: unknown) => {
    if (isFinished) return;
    finish();
    crew.fail(error);
    const closing = closeSource();
    // `error` is the one to report, also if closing fails. After an abort
    // nothing waits for the source, which may never close.
    if (signal.aborted) closing?.catch(ignoreError);
    if (signal.aborted || !closing) reject(error);
    else
      closing.then(
        () => reject(error),
        () => reject(error),
      );
  };

  const next = async (): Promise<IOperatorInput> => {
    if (failure) {
      const { error } = failure;
      failure = undefined;
      throw error;
    }
    signal.throwIfAborted();
    if (isFinished) return { done: true, value: undefined };
    // Only now, so that nothing is begun before it's asked for.
    if (isGiven) crew.take();
    isGiven = false;
    reading = Promise.withResolvers();
    schedule();
    return reading.promise;
  };

  // One call runs at a time, in the order they were made.
  let running: Promise<unknown> = Promise.resolve();
  const inTurn = (call: () => Promise<IOperatorInput>) => {
    const result = running.then(call);
    running = result.catch(ignoreError);
    return result;
  };
  return createResult({
    next: () => inTurn(next),
    return: () =>
      inTurn(async () => {
        finish();
        crew.close();
        await closeSource();
        return { done: true, value: undefined };
      }),
  });
}

/** Starts the operators, and closes the source if one throws. */
function start(source: unknown, create: () => ICrew): ICrew {
  try {
    return create();
  } catch (error) {
    // Nothing is opened yet, but a source that is an iterator was given open.
    // `error` is what is thrown, also if closing it throws or rejects.
    if (isIterator(source)) {
      new Promise((settle) => settle(source.return?.())).catch(ignoreError);
    }
    throw error;
  }
}
