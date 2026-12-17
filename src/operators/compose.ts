import type {
  ICreateOperator,
  IOperatorInput,
  IWaitOperator,
  IYieldedHandleNext,
} from "../runner/protocol.ts";
import { splitOptions } from "../runner/options.ts";
import { createRunner, type IRunner } from "../runner/runner.ts";
import type { IYieldedComposeOptions } from "../types.ts";
import { assertIsCallback } from "../utils/callback.ts";
import { toConcurrentCount } from "../utils/count.ts";
import { map } from "./map.ts";

/**
 * `Yielded.compose(…operators, { concurrent })`: an operator like any other,
 * made of several, which takes what the first of them takes and gives what the
 * last one gives. It has one runner, or up to `concurrent`, each with its own
 * copy of the operators and one item at a time. What it does is the first of
 * these that it can:
 *
 * - WRITE: an item is ready, so give it on;
 * - start another runner, if none is free for the next item;
 * - WAIT: for an item, if a runner is free, or for one in work to go on.
 *
 * So with more than one it gives the items in the order they're ready, not the
 * source's. Anything can run in it. The copies share what an operator
 * remembers, such as what `take` has left or an `index`, but it sees the items
 * in the order they get to it.
 */
export function compose<TIn, TOut>(
  ...rest: unknown[]
): ICreateOperator<TIn, TOut> {
  const { operators, options } = splitOptions<IYieldedComposeOptions>(rest);
  const count = toConcurrentCount(options?.concurrent ?? 1);
  for (const operator of operators) {
    assertIsCallback("compose", "operator", operator);
  }
  // A runner needs an operator to start at.
  if (operators.length === 0) operators.push(map((item) => item));

  return function createCompose(pipelineOptions) {
    // Once, so that the copies share what an operator remembers.
    const copies = operators.map((operator) => operator(pipelineOptions));
    return function* runCompose(
      self,
    ): Generator<IYieldedHandleNext<TOut> | IWaitOperator, void, any> {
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
            yield { type: "WRITE", data: output.data as TOut };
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
    };
  };
}
