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
  const item = () => {
    const output = runner.output();
    return output && !output.done ? { data: output.value } : undefined;
  };

  return {
    nextTurn: () => runner.nextTurn(),
    wantsItem: () => runner.wantsItem(),
    give: (input) => runner.give(input),
    // An error goes out as the next item would, after those before it.
    output: () => item() ?? runner.failure(),
    take() {
      runner.take();
      runner.ask();
    },
    isIdle: () => runner.isIdle(),
    isDone: () => runner.output()?.done === true,
    close: () => runner.close(),
    fail: (error) => runner.fail(error),
  };
}
