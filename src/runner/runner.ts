// Takes items through operators, one after another: those of a pipeline, or
// one copy of those in a block.
import { isIdle, startCopy, wantsItem } from "./copy.ts";
import type { IOperatorInput, IRunOperator } from "./protocol.ts";

export type IRunner = {
  /** Asks for an item, which is in `output` once it is there. */
  ask(): void;
  /** The item it was asked for, or the end. */
  output(): IOperatorInput | undefined;
  /** Takes that item, so that `ask` can ask for another. */
  take(): void;
  /** Whether the first operator needs an item. */
  wantsItem(): boolean;
  give(input: IOperatorInput): void;
  /** Whether it has nothing in work, and only waits for an item. */
  isIdle(): boolean;
  /** The furthest down that can go on, or -1. */
  furthest(): number;
  /** Lets that one go on. */
  goOn(): void;
  close(): void;
  fail(error: unknown): void;
};

/**
 * Starts a copy of each operator. They pull: one goes on only once the one
 * after it wants an item. `onReady` is called when something can go on that
 * had to wait, and `onEnough` when no more items are needed. What that gives
 * is awaited before anything after it goes on.
 */
export function createRunner(
  operators: IRunOperator<any>[],
  onReady: () => void,
  onEnough?: () => Promise<unknown> | undefined,
): IRunner {
  const steps = operators.map((run) => startCopy(run, onReady));
  const last = steps.at(-1)!;
  /** Whoever comes after the last one wants an item. */
  let isAsked = false;

  const isWanted = (index: number) =>
    steps[index] === last ? isAsked : wantsItem(steps[index + 1]);

  const canGoOn = (index: number) => {
    const { state, isInsideReady } = steps[index]!;
    switch (state) {
      case "ready":
        return true;
      case "paused":
        return isWanted(index) || isInsideReady;
      case "holding":
        // What the last one has is for `take`.
        return (steps[index] !== last && isWanted(index)) || isInsideReady;
      case "done":
        return steps[index] !== last && isWanted(index);
      default:
        return isInsideReady;
    }
  };
  const furthest = () => {
    let index = steps.length - 1;
    while (index >= 0 && !canGoOn(index)) index--;
    return index;
  };
  /** Closes the operators before `index`, the nearest first. */
  const closeBefore = (index: number) => {
    for (const step of steps.slice(0, index).reverse()) {
      if (step.state !== "done") step.close();
    }
  };

  return {
    ask: () => void (isAsked = true),
    output() {
      if (last.state === "done") return { done: true, value: undefined };
      if (last.state !== "holding" || !isAsked) return undefined;
      return { done: false, value: last.data };
    },
    take() {
      isAsked = false;
      last.take();
    },
    wantsItem: () => wantsItem(steps[0]),
    give: (input) => steps[0]!.give(input),
    isIdle: () => steps.every(isIdle),
    furthest,
    goOn() {
      const index = furthest();
      const step = steps[index]!;
      const next = steps[index + 1];
      if (step.state === "holding" && wantsItem(next)) {
        return next!.give({ done: false, value: step.take() });
      }
      if (step.state === "done") {
        return next!.give({ done: true, value: undefined });
      }
      if (
        step.state !== "ready" &&
        !(step.state === "paused" && isWanted(index))
      ) {
        return step.goOnInside();
      }
      step.goOn();
      // `goOn` has changed it, which TypeScript can't see.
      const state = step.state as typeof last.state;
      if (state === "failed") throw step.error;
      if (state !== "done") return;
      closeBefore(index);
      const closing = onEnough?.();
      if (closing) step.finishAfter(closing);
    },
    close: () => closeBefore(steps.length),
    fail(error) {
      for (const step of steps.toReversed()) step.fail(error);
    },
  };
}
