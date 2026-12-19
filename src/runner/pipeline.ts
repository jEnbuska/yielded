// A pipeline: its source, its signal, and its reader.
import { getCrew, type ICrew } from "../crews/crew.ts";
import {
  createStations,
  failGenerators,
  startGenerators,
} from "../crews/stations.ts";
import { ignoreError } from "../utils/ignoreError.ts";
import { createOperators, splitOptions } from "./options.ts";
import type { IOperatorInput } from "./protocol.ts";
import { pipelineMethods } from "./result.ts";
import { isIterator, openSource } from "./source.ts";

/**
 * The pipeline: a source, a signal, and a crew that takes the items through
 * the operators, up to `concurrent` at a time.
 *
 * `next()` asks for an item, and nothing runs before the first one, which
 * begins the pipeline (`begin`): it starts a generator of each operator and
 * reads the source's first item itself, and only then creates the crew,
 * which is what depends on the order and on `concurrent`. From there on the
 * crew goes
 * on by itself, and `takeTurns` does the pipeline's part each time the crew
 * says something has changed: it gives the reader the crew's item, and the
 * crew an item of the source when it takes one. With one item at a time, the
 * next one is begun only when it's asked for.
 */
export function createPipeline(source: unknown, ...rest: unknown[]): unknown {
  const { operators, concurrent, order, signal } = splitOptions(rest);

  /** The `next()` that is running. */
  let reading: PromiseWithResolvers<IOperatorInput> | undefined;
  /** The reader has the crew's item, which the crew keeps until the next read. */
  let isGiven = false;
  /** An item of the source, until the crew takes it. The end stays. */
  let arrived: IOperatorInput | undefined;
  let isSourceBusy = false;
  let isBegun = false;
  /** The first read is beginning the pipeline. */
  let isBeginning = false;
  let isFinished = false;
  let isScheduled = false;
  /** An error from between two calls of `next()`. The later one gives it. */
  let failure: { error: unknown } | undefined;

  /**
   * What the runners share, by the operators' indexes: for each operator,
   * its generators that want an item (`idle`) and those that have one, in
   * the order of the items (`work`). They are empty until the first read.
   * In an "unordered" pipeline these are the first runner's, and each
   * later one has its own.
   */
  const stations = orCloseSource(source, () =>
    createStations(createOperators(operators, { signal, order })),
  );
  /**
   * Takes the items through the operators, with up to `concurrent` runners.
   * There is none before the first read has started the generators.
   */
  let crew: ICrew | undefined;

  /**
   * The first read begins the pipeline. Nothing has run before it, and
   * `reading` is the read that waits for what this finds.
   */
  const begin = async () => {
    isBeginning = true;
    try {
      // 1. A generator of each operator is started, the last operator's
      //    first, each up to its first message. No order, count or runner
      //    has a part in it.
      const wantItems = await startGenerators(stations, () => isFinished);
      if (isFinished) return;

      // 2. The source's first item. Not when an operator has returned at
      //    once, as `take(0)` does: then the source is never read, only
      //    returned.
      const first = wantItems ? await readSource() : undefined;
      if (isFinished) return;

      // 3. Only now what depends on the order and on `concurrent`. The
      //    crew places what the generators answered, and has no runner
      //    before there is a call to make.
      crew = getCrew(order)({
        stations,
        concurrent,
        order,
        onReady: () => schedule(),
        onEnough: () => closeSource(),
      });
      await crew.start();
      if (isFinished) return;

      // 4. The simple cases, which never have a runner: the pipeline is
      //    done already, as after a `take(0)`, or the source has no items,
      //    and the generators get the end.
      if (crew.isDone()) return end();
      arrived = first;
    } catch (error) {
      return stop(error);
    } finally {
      isBeginning = false;
    }
    schedule();
  };

  const takeTurns = () => {
    isScheduled = false;
    try {
      while (true) {
        if (isFinished) return;
        signal.throwIfAborted();
        // What it finds meanwhile is acted on once the first read is set up.
        if (isBeginning || !crew) return;
        const output = isGiven ? undefined : crew.output();
        if (output && "error" in output) throw output.error;
        if (output && reading) {
          isGiven = true;
          reading.resolve({ done: false, value: output.data });
          reading = undefined;
          continue;
        }
        if (crew.isDone()) return end();
        if (arrived && crew.wantsItem()) {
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
  // Not at once: what the crew says in one go is then acted on once.
  const schedule = () => {
    if (isScheduled) return;
    isScheduled = true;
    queueMicrotask(takeTurns);
  };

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
    // The generators that are started, with or without a crew yet.
    if (crew) crew.fail(error);
    else failGenerators(stations, error);
    const closing = closeSource();
    const report = () => reject(error);
    // `error` is the one to report, also if closing fails. After an abort
    // nothing waits for the source, which may never close.
    if (closing && !signal.aborted) return void closing.then(report, report);
    closing?.catch(ignoreError);
    report();
  };

  /** Throws what the pipeline has failed with since the last read. */
  const throwIfFailed = () => {
    if (failure) {
      const { error } = failure;
      failure = undefined;
      throw error;
    }
    signal.throwIfAborted();
  };

  const next = async (): Promise<IOperatorInput> => {
    throwIfFailed();
    if (isFinished) return { done: true, value: undefined };
    if (isGiven) crew?.take();
    isGiven = false;
    reading = Promise.withResolvers();
    // Only now, so that nothing is begun before it's asked for.
    if (isBegun) schedule();
    else void begin();
    isBegun = true;
    return reading.promise;
  };

  // One call runs at a time, in the order they were made.
  let running: Promise<unknown> = Promise.resolve();
  const inTurn = (call: () => Promise<IOperatorInput>) => {
    const result = running.then(call);
    running = result.catch(ignoreError);
    return result;
  };
  // Its own `next` and `return`, with the resolvers behind them.
  return Object.assign(Object.create(pipelineMethods), {
    next: () => inTurn(next),
    return: () =>
      inTurn(async () => {
        finish();
        crew?.close();
        await closeSource();
        return { done: true, value: undefined };
      }),
  });
}

/** Creates what the operators need, and closes the source if one throws. */
function orCloseSource<T>(source: unknown, create: () => T): T {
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
