import { describe } from "../utils/describe.ts";
import { END, type IYieldedHandleNext } from "./protocol.ts";

export type IAnyOperator = Generator<
  IYieldedHandleNext<unknown, boolean>,
  void,
  any
>;
type IOperatorState = IteratorResult<
  IYieldedHandleNext<unknown, boolean>,
  void
>;

export type IResult = IteratorResult<unknown>;

/** What a pipeline reads from, and a pipeline itself: `close` closes all of it. */
export type ISyncPulled = { next(): IResult; close(): void };
export type IAsyncPulled = {
  next(): IResult | Promise<IResult>;
  close(): unknown;
};

/**
 * What an operator wants next: to be given an item (`"read"`), nothing more
 * (`"done"`), or to hand over a value. `wait` says the value goes back to the
 * operator once it's awaited, instead of on to the next one.
 */
type IStepAction =
  | { value: unknown; awaited: boolean; wait: boolean }
  | "read"
  | "done";

export const over: IteratorReturnResult<undefined> = {
  done: true,
  value: undefined,
};

export type IStep = ReturnType<typeof createStep>;

// An operator is a generator object, so it can run in one pipeline only.
const used = new WeakSet<object>();

/**
 * One operator, started up to its first `yield`, as a runner reads it. `read`
 * says what the operator wants next, `give` hands it what it asked for, and
 * `end` tells it there are no more items.
 */
function createStep(operator: IAnyOperator) {
  let current: IOperatorState = operator.next();
  /** Whether the runner has to await for this operator: it makes a pipeline async. */
  const isAwaited = !current.done && current.value.awaited;
  let delivered = false;
  let inputDone = false;
  let closed = false;
  const advance = (state: IOperatorState) => {
    current = state;
    delivered = false;
  };
  return {
    isAwaited,
    read(): IStepAction {
      while (!current.done) {
        const message = current.value;
        if (!delivered) {
          delivered = true;
          if (message.wait) {
            if (isAwaited) {
              return { value: message.wait, awaited: true, wait: true };
            }
            throw new TypeError(
              "An operator that yields `wait` must say `awaited: true` in its first message",
            );
          }
          if (message.output) {
            return {
              value: message.output.value,
              awaited: message.awaited,
              wait: false,
            };
          }
        }
        if (message.more) return inputDone ? "done" : "read";
        advance(operator.next());
      }
      return "done";
    },
    /** The item it asked to read, or what it waited for. */
    give(value: unknown) {
      advance(operator.next(value));
    },
    end() {
      inputDone = true;
      const asked = !current.done && current.value.end;
      advance(asked ? operator.next(END) : over);
    },
    /**
     * Closes the operator, once. It says whether what the operator read from
     * still has items, and so needs closing too.
     */
    close(): boolean {
      if (closed) return false;
      closed = true;
      current = over;
      operator.return();
      return !inputDone;
    },
  };
}

/**
 * Starts the operators up to their first `yield`, which reads no item and
 * calls no callback: it checks their arguments. `where` names the call in
 * the error for an argument that isn't an operator, or is one already used.
 */
export function startSteps(where: string, operators: unknown[]): IStep[] {
  return operators.map((operator, index) => {
    const isOperator =
      typeof operator === "object" &&
      operator !== null &&
      typeof (operator as IAnyOperator).next === "function";
    if (!isOperator) {
      throw new TypeError(
        `${where}: operator ${index + 1} must be an operator, such as Yielded.map(mapper), but got ${describe(operator)}`,
      );
    }
    if (used.has(operator)) {
      throw new TypeError(
        `${where}: operator ${index + 1} is already in a pipeline. An operator works in one pipeline only: call Yielded.map(mapper) again for the next one`,
      );
    }
    used.add(operator);
    return createStep(operator as IAnyOperator);
  });
}
