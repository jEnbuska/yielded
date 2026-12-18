// Takes items through operators, one after another: those of a pipeline, or
// one copy of those in a block.
import { isIdle, startCopy, wantsItem } from "./copy.ts";
import type { IOperatorInput, IRunOperator } from "./protocol.ts";

/** Something an operator can do now. */
export type ITurn = {
  /** Which operator. The highest is the furthest down. */
  at: number;
  take(): void;
};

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
  /** Whether an operator has failed, so it takes no new item. */
  hasFailed(): boolean;
  /** The error of that operator, once every item before it is out. */
  failure(): { error: unknown } | undefined;
  /** What to do next: what the operator furthest down can do. */
  nextTurn(): ITurn | undefined;
  close(): void;
  fail(error: unknown): void;
};

/**
 * Starts a copy of each operator. They pull: one goes on only once the one
 * after it wants an item. `onReady` is called when something can go on that
 * had to wait, and `onEnough` when no more items are needed. What that gives
 * is awaited before anything after it goes on. One answer is awaited at a
 * time: a runner works on one item.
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
  /**
   * The operator that failed. Those after it go on with the items they have,
   * which were before the one it failed with. If one of them fails too, its
   * error is the earlier one.
   */
  let failed: { at: number; error: unknown } | undefined;

  /** Closes the operators before `index`, the nearest first. */
  const closeBefore = (index: number) => {
    for (const step of steps.slice(0, index).reverse()) {
      if (step.state !== "done") step.close();
    }
  };
  const goOn = (index: number) => {
    const step = steps[index]!;
    step.goOn();
    if (step.state === "failed") {
      failed = { at: index, error: step.error };
      // Nobody gets to what those before it have.
      return closeBefore(index);
    }
    if (step.state !== "done") return;
    closeBefore(index);
    // It has returned, so an error from before it is of an item nobody needs.
    if (failed && failed.at < index) failed = undefined;
    const closing = onEnough?.();
    if (closing) step.finishAfter(closing);
  };

  /**
   * What operator `index` can do, if anything. While one of them awaits an
   * answer, the runner's item is there, so the others wait for it: only a
   * block goes on, with the work that is its own.
   */
  const turnAt = (index: number, isAwaiting: boolean) => {
    const step = steps[index]!;
    if (isAwaiting) {
      if (step.isBlock && step.state === "ready") return () => goOn(index);
      if (step.isInsideReady) return () => step.goOnInside();
      return undefined;
    }
    const next = steps[index + 1];
    const isWanted = next ? wantsItem(next) : isAsked;
    if (next && isWanted && step.state === "holding") {
      return () => next.give({ done: false, value: step.take() });
    }
    if (next && isWanted && step.state === "done") {
      return () => next.give({ done: true, value: undefined });
    }
    if (step.state === "ready" || (step.state === "paused" && isWanted)) {
      return () => goOn(index);
    }
    if (step.isInsideReady) return () => step.goOnInside();
    return undefined;
  };

  /**
   * An operator that got its answer goes on with it, and gives what it then
   * has, before anything else: nobody looks for other work in between.
   */
  const answeredTurnAt = (index: number) => {
    const step = steps[index]!;
    const next = steps[index + 1];
    if (!step.hasAnswer) return undefined;
    if (step.state === "ready") return () => goOn(index);
    if (step.state === "holding" && wantsItem(next)) {
      return () => next!.give({ done: false, value: step.take() });
    }
    return undefined;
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
    hasFailed: () => !!failed,
    failure() {
      if (!failed || !steps.slice(failed.at + 1).every(isIdle))
        return undefined;
      return { error: failed.error };
    },
    nextTurn() {
      for (let at = steps.length - 1; at >= 0; at--) {
        const take = answeredTurnAt(at);
        if (take) return { at, take };
      }
      const isAwaiting = steps.some((step) => step.state === "awaiting");
      for (let at = steps.length - 1; at >= 0; at--) {
        const take = turnAt(at, isAwaiting);
        if (take) return { at, take };
      }
      return undefined;
    },
    close: () => closeBefore(steps.length),
    fail(error) {
      for (const step of steps.toReversed()) step.fail(error);
    },
  };
}
