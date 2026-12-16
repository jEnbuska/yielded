import type { IYieldedParallel } from "../overloads.ts";
import type { ICreateOperator } from "../runner/protocol.ts";
import {
  createStep,
  started,
  startSteps,
  unknownMessage,
  type IAnyOperator,
  type IStep,
} from "../runner/step.ts";
import { toParallelCount } from "../utils/count.ts";

/**
 * The block's operators as one: the runner's loop (`runner/pipeline.ts`) over
 * them, which passes on what it can't do itself, a READ and a RESOLVE.
 */
function* chain(steps: IStep[]): IAnyOperator {
  const last = steps.length - 1;
  let isReading = false;

  function* run(): IAnyOperator {
    let index = last;
    while (true) {
      if (index < 0) {
        isReading = true;
        const data: unknown = yield { type: "READ" };
        isReading = false;
        // Without operators, every item goes on as it is.
        if (last < 0) yield { type: "WRITE", data };
        else steps[(index = 0)]!.resume(data);
        continue;
      }
      const step = steps[index]!;
      const message = step.read();
      if (!message) {
        for (let at = index - 1; at >= 0; at--) steps[at]!.close();
        if (index === last) return;
        steps[++index]!.end();
        continue;
      }
      switch (message.type) {
        case "READ":
          index--;
          break;
        case "WRITE":
          if (index === last) yield message;
          else steps[++index]!.resume(message.data);
          break;
        case "TAP":
          step.resume(message.data);
          break;
        case "RESOLVE":
          step.resume(yield message);
          break;
        default:
          throw unknownMessage(message);
      }
    }
  }

  try {
    try {
      yield started;
      yield* run();
    } catch (error) {
      // The read itself failed: the source didn't end.
      isReading = false;
      throw error;
    } finally {
      if (isReading && last >= 0) {
        isReading = false;
        steps[0]!.end();
        yield* run();
      }
    }
  } catch (error) {
    for (let at = last; at >= 0; at--) steps[at]!.fail(error);
    throw error;
  } finally {
    for (let at = last; at >= 0; at--) steps[at]!.close();
  }
}

/** One copy of the block's operators, with at most one item in flight. */
type ILane = {
  step: IStep;
  /** What it was waiting for, once that has settled. */
  settled?: { data: unknown; failed: boolean };
};

function* lanesOf(count: number, operators: unknown[]): IAnyOperator {
  // A copy is started when the ones before it are all waiting or finished.
  const lanes: ILane[] = [];
  const startLane = () => {
    const where = "Yielded.parallel(count, …operators)";
    const steps = startSteps(where, operators);
    const lane: ILane = { step: createStep(chain(steps)) };
    lanes.push(lane);
    return lane;
  };
  // Every lane that isn't finished or waiting is in one of these two. Those
  // whose Promise has settled go first, in the order they did.
  const settled: ILane[] = [];
  const idle = [startLane()];
  const inFlight = new Set<Promise<void>>();
  let isReading = false;
  let isEnded = false;

  const wait = (lane: ILane, data: unknown) => {
    const waiting: Promise<void> = Promise.resolve(data)
      .then(
        (value) => ({ data: value, failed: false }),
        (error: unknown) => ({ data: error, failed: true }),
      )
      .then((outcome) => {
        inFlight.delete(waiting);
        lane.settled = outcome;
        settled.push(lane);
      });
    inFlight.add(waiting);
  };

  function* run(): IAnyOperator {
    while (true) {
      let lane = settled.shift() ?? idle.shift();
      if (!lane && !isEnded && lanes.length < count) lane = startLane();
      if (!lane) {
        if (inFlight.size === 0) return;
        yield { type: "RESOLVE", data: Promise.race(inFlight) };
        continue;
      }
      const { step, settled: outcome } = lane;
      if (outcome) {
        lane.settled = undefined;
        if (outcome.failed) throw outcome.data;
        step.resume(outcome.data);
      }
      const message = step.read();
      if (!message) continue;
      if (message.type === "RESOLVE") {
        wait(lane, message.data);
        continue;
      }
      // It goes on before the others, so a block with nothing to await runs
      // all of its items through one copy, as they would run outside it.
      idle.unshift(lane);
      switch (message.type) {
        case "READ":
          if (isEnded) step.end();
          else if (settled.length === 0) {
            isReading = true;
            const item: unknown = yield message;
            isReading = false;
            step.resume(item);
          }
          break;
        case "WRITE":
          yield message;
          break;
        case "TAP":
          step.resume(message.data);
          break;
        default:
          throw unknownMessage(message);
      }
    }
  }

  try {
    try {
      yield started;
      yield* run();
    } catch (error) {
      isReading = false;
      throw error;
    } finally {
      // The source ended at a READ: what is in flight is still to be given.
      if (isReading) {
        isReading = false;
        isEnded = true;
        yield* run();
      }
    }
  } catch (error) {
    for (const { step } of lanes) step.fail(error);
    throw error;
  } finally {
    for (const { step } of lanes) step.close();
  }
}

/**
 * `Yielded.parallel(count, …operators)`: an operator like any other, made of
 * its own, which takes what the first of them takes and gives what the last
 * one gives. It runs up to `count` copies of them, each with one item at a
 * time. When a copy waits for a `Yielded.resolve(…)`, the next copy reads the
 * next item, so up to `count` items are in flight at once, and each is given
 * on as it's ready, so not in the source's order.
 *
 * Anything can run in it. But an operator that remembers the items before,
 * such as `take`, `batch` or an `index`, remembers those of its own copy.
 */
export const parallel: IYieldedParallel = (
  parallelCount: number,
  ...operators: ICreateOperator<any>[]
): ICreateOperator<any> => {
  const count = toParallelCount(parallelCount);
  return () => lanesOf(count, operators);
};
