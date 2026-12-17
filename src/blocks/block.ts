// A block: what `Yielded.compose(…)` gives. It is an operator to the runner it
// is in, and has a crew inside that does the work.
import type {
  IOperatorInput,
  IOperatorSelf,
  IRunBlock,
  IRunOperator,
} from "../runner/protocol.ts";
import type { ITurn } from "../runner/runner.ts";
import type { IYieldedOrder } from "../types.ts";

export type ICrewOptions = {
  operators: IRunOperator<any>[];
  /** How many items can be in work at once. */
  count: number;
  order: IYieldedOrder;
  /** To be called at once when something can go on that had to wait. */
  onReady(): void;
};

/** Takes items through the operators of a block, several at a time. */
export type ICrew = {
  /** What to do next: what the operator furthest down can do. */
  nextTurn(): ITurn | undefined;
  /** Whether it takes an item, or the end, now. */
  wantsItem(): boolean;
  give(input: IOperatorInput): void;
  /** The item that goes out next, if it is ready, or the error instead. */
  output(): { data: unknown } | { error: unknown } | undefined;
  /** Takes that item. */
  take(): void;
  /** Whether it has nothing in work, and only waits for an item. */
  isIdle(): boolean;
  /** Whether all of it has returned. */
  isDone(): boolean;
  close(): void;
  fail(error: unknown): void;
};

/**
 * What a block does is the first of these that it can: give the item that goes
 * out next, take one that has come, or wait for either.
 */
export function* runBlock(crew: ICrew, self: IOperatorSelf): IRunBlock {
  // One turn at a time, so that something further down the pipeline can go
  // on first.
  self.goOn = () => {
    crew.nextTurn()?.take();
    if (!crew.nextTurn()) return true;
    self.onReady();
    return !!crew.output();
  };
  /** An item that there may be no place for yet, or the end, which stays. */
  let arrived: IOperatorInput | undefined;
  try {
    // Nothing is run before the first read.
    yield { type: "TAP", data: undefined };
    self.onReady();
    while (true) {
      const output = crew.output();
      if (output) {
        if ("error" in output) throw output.error;
        yield { type: "WRITE", data: output.data };
        crew.take();
        self.onReady();
      } else if (crew.isDone()) {
        return;
      } else if (arrived && crew.wantsItem()) {
        crew.give(arrived);
        if (!arrived.done) arrived = undefined;
        self.onReady();
      } else {
        const input: IOperatorInput | undefined = yield {
          type: "WAIT",
          wantsItem: !arrived && crew.wantsItem(),
          isIdle: (!arrived || !!arrived.done) && crew.isIdle(),
        };
        if (input) arrived = input;
      }
    }
  } catch (error) {
    crew.fail(error);
    throw error;
  } finally {
    crew.close();
  }
}
