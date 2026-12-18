import { createRunner } from "../runner/runner.ts";
import type { ICrew, ICrewOptions } from "./crew.ts";

/**
 * One runner, with one item at a time. There is nothing to put in order then,
 * so it is the crew for a count of 1, whatever the order.
 */
export function createSolo({
  operators,
  onReady,
  onEnough,
}: ICrewOptions): ICrew {
  const runner = createRunner(operators, onReady, onEnough);
  runner.ask();
  /** In an object, because `undefined` can be thrown too. */
  let failure: { error: unknown } | undefined;

  return {
    nextTurn() {
      const turn = failure ? undefined : runner.nextTurn();
      if (!turn) return undefined;
      const take = () => {
        try {
          turn.take();
        } catch (error) {
          // It goes out as the next item would.
          failure = { error };
          runner.fail(error);
        }
      };
      return { at: turn.at, take };
    },
    wantsItem: () => !failure && runner.wantsItem(),
    give: (input) => runner.give(input),
    output() {
      if (failure) return failure;
      const output = runner.output();
      return output && !output.done ? { data: output.value } : undefined;
    },
    take() {
      runner.take();
      runner.ask();
    },
    isIdle: () => runner.isIdle(),
    isDone: () => !failure && runner.output()?.done === true,
    close: () => runner.close(),
    fail: (error) => runner.fail(error),
  };
}
