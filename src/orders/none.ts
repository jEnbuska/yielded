import type {
  IOperatorInput,
  IOperatorSelf,
  IRunBlock,
  IRunOperator,
} from "../runner/protocol.ts";
import { createRunner, type IRunner } from "../runner/runner.ts";

/**
 * `order: "none"`: the items go out as they're ready, and overtake each other
 * anywhere. What it does is the first of these that it can:
 *
 * - WRITE: an item is ready, so give it on;
 * - start another runner, if none is free for the next item;
 * - WAIT: for an item, if a runner is free, or for one in work to go on.
 */
export function* runUnordered(
  copies: IRunOperator<any>[],
  count: number,
  self: IOperatorSelf,
): IRunBlock {
  const runners: IRunner[] = [];
  /** Runners with an item to give. */
  const ready: { runner: IRunner; data: unknown }[] = [];
  /** Runners that need the next item. */
  const free: IRunner[] = [];
  let finished = 0;
  /** In an object, because `undefined` can be thrown too. */
  let failure: { error: unknown } | undefined;
  let isEnded = false;

  const start = () => {
    const runner = createRunner(copies, {
      onReady: self.onReady,
      onWant: () => free.push(runner),
      onOutput(output) {
        if (output.done) finished++;
        else ready.push({ runner, data: output.value });
      },
    });
    runners.push(runner);
    return runner;
  };
  const ask = (runner: IRunner) => {
    runner.ask();
    self.onReady();
  };
  const give = (input: IOperatorInput) => {
    free.shift()!.give(input);
    self.onReady();
  };

  const furthest = () =>
    runners.reduce((best, runner) =>
      runner.furthest() > best.furthest() ? runner : best,
    );
  const isBusy = () => !failure && furthest().furthest() !== -1;
  // One runner goes on at a time, so that something further down the
  // pipeline can go first.
  self.goOn = () => {
    if (isBusy()) {
      try {
        furthest().goOn();
      } catch (error) {
        // What is ready is given first.
        failure = { error };
      }
    }
    if (isBusy()) self.onReady();
    return ready.length > 0 || !isBusy();
  };

  // One that checks something in its generator throws here.
  const first = start();
  try {
    // Nothing is run before the first read.
    yield { type: "TAP", data: undefined };
    ask(first);
    while (true) {
      const output = ready.shift();
      if (output) {
        yield { type: "WRITE", data: output.data };
        ask(output.runner);
      } else if (failure) {
        throw failure.error;
      } else if (isEnded && free.length > 0) {
        give({ done: true, value: undefined });
      } else if (
        !isBusy() &&
        !isEnded &&
        free.length === 0 &&
        runners.length < count
      ) {
        ask(start());
      } else if (finished === runners.length) {
        return;
      } else {
        const wantsItem = !isEnded && free.length > 0;
        const input: IOperatorInput | undefined = yield {
          type: "WAIT",
          wantsItem,
          isIdle: free.length + finished === runners.length,
        };
        if (input?.done) isEnded = true;
        else if (input) give(input);
      }
    }
  } catch (error) {
    for (const runner of runners) runner.fail(error);
    throw error;
  } finally {
    for (const runner of runners) runner.close();
  }
}
