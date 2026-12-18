// A block: what `Yielded.compose(…)` gives. It is an operator to the crew or
// runner it is in, and has a crew of its own that does the work.
import type {
  IAnyOperator,
  IOperatorInput,
  IOperatorSelf,
} from "../runner/protocol.ts";
import type { ICrew } from "./crew.ts";

/**
 * What a block does is the first of these that it can: give the item that goes
 * out next, take one that has come, or wait for either.
 */
export function* runBlock(crew: ICrew, self: IOperatorSelf): IAnyOperator {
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
  // Giving it an item is nobody's work, so one that comes while it holds an
  // item to give goes straight to its crew.
  self.canTake = () => !arrived && crew.wantsItem();
  self.accept = (input) => {
    crew.give(input);
    if (input.done) arrived = input;
    self.onReady();
  };
  try {
    // Nothing is run before the first read.
    yield { type: "RESOLVE", data: undefined };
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
