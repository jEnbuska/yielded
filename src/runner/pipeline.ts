// A pipeline: its source, its signal, and whose turn it is.
import { compose } from "../operators/compose.ts";
import type { IYieldedOptions } from "../types.ts";
import { ignoreError } from "../utils/ignoreError.ts";
import { splitOptions } from "./options.ts";
import type { IOperatorInput } from "./protocol.ts";
import { createResult } from "./result.ts";
import { createRunner, type IRunner } from "./runner.ts";
import { assertIsAbortSignal, isIterator, openSource } from "./source.ts";

/**
 * The pipeline: a source, a signal, and a runner with the operators, to which
 * `Yielded.compose(…)` is one like any other.
 *
 * `next()` asks the last operator for an item, and one that wants nothing,
 * such as `take(0)`, never reaches the source. From there on `takeTurns` lets
 * one operator go on at a time, always the furthest down that can. The source
 * comes after all of them.
 */
export function runPipeline(source: unknown, ...rest: unknown[]): unknown {
  const { operators, signal } = readArguments(rest);

  /** The `next()` that is running. */
  let reading: PromiseWithResolvers<IOperatorInput> | undefined;
  /** An item of the source, until the first operator takes it. */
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
        const output = runner.output();
        const turn = runner.nextTurn();
        if (reading && output) {
          if (output.done) finish();
          else runner.take();
          reading.resolve(output);
          reading = undefined;
        } else if (turn) {
          turn.take();
        } else if (arrived && runner.wantsItem()) {
          runner.give(arrived);
          arrived = undefined;
        } else if (runner.wantsItem() && !isSourceBusy) {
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

  const runner = start(source, () =>
    createRunner(
      operators.map((operator) => operator({ signal })),
      schedule,
      () => closeSource(),
    ),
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
  const stop = (error: unknown) => {
    if (isFinished) return;
    finish();
    runner.fail(error);
    const reject = () => {
      if (reading) reading.reject(error);
      else failure = { error };
    };
    const closing = closeSource();
    // `error` is the one to report, also if closing fails. After an abort
    // nothing waits for the source, which may never close.
    if (signal.aborted) closing?.catch(ignoreError);
    if (signal.aborted || !closing) reject();
    else closing.then(reject, reject);
  };

  const next = async (): Promise<IOperatorInput> => {
    if (failure) {
      const { error } = failure;
      failure = undefined;
      throw error;
    }
    signal.throwIfAborted();
    if (isFinished) return { done: true, value: undefined };
    reading = Promise.withResolvers();
    runner.ask();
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
        runner.close();
        await closeSource();
        return { done: true, value: undefined };
      }),
  });
}

/** What comes after the source: the operators, and the options at the end. */
function readArguments(rest: unknown[]) {
  const { operators, options = {} } = splitOptions<IYieldedOptions>(rest);
  // Without one, a signal of its own that nothing aborts: a shared one would
  // hold on to the listener of each pipeline that isn't read to its end.
  const { signal = new AbortController().signal, ...composeOptions } = options;
  assertIsAbortSignal(signal);
  const isConcurrent = composeOptions.concurrent !== undefined;
  // The usual case: the pipeline's runner takes the operators as they are.
  if (!isConcurrent && operators.length > 0) return { operators, signal };
  // Several items at once is what a block does, so all of them go into one.
  // With no operators, the block is the one the runner needs to start at.
  return { operators: [compose(...operators, composeOptions)], signal };
}

/** Starts the operators, and closes the source if one throws. */
function start(source: unknown, startRunner: () => IRunner): IRunner {
  try {
    return startRunner();
  } catch (error) {
    // Nothing is opened yet, but a source that is an iterator was given open.
    // `error` is what is thrown, also if closing it throws or rejects.
    if (isIterator(source)) {
      new Promise((settle) => settle(source.return?.())).catch(ignoreError);
    }
    throw error;
  }
}
