import { describe } from "../utils/describe.ts";
import { ignoreError } from "../utils/ignoreError.ts";
import type { IYieldedHandleNext, IYieldedOperator } from "./protocol.ts";
import { isIterator } from "./source.ts";

export type IAnyOperator = IYieldedOperator<any, unknown>;
type IMessage = IYieldedHandleNext<unknown>;
type IState = ReturnType<IAnyOperator["next"]>;

export type IStep = ReturnType<typeof createStep>;

const finished: IState = { done: true, value: undefined };

/** One operator, started up to its first `yield`, as a runner reads it. */
export function createStep(operator: IAnyOperator) {
  // `undefined` once it has given an item: it goes on when it's read again.
  let state: IState | undefined = operator.next();
  const close = () => {
    state = finished;
    // One that yields in a `finally` block takes more than one return.
    while (!operator.return().done);
  };
  return {
    /** What it wants next, or `undefined` when it has finished. */
    read(): IMessage | undefined {
      state ??= operator.next();
      const message = state.value;
      if (state.done) state = finished;
      else if (state.value.type === "WRITE") state = undefined;
      return message || undefined;
    },
    /** Hands it what its message asked for. */
    resume(data: unknown) {
      state = operator.next(data);
    },
    /** Tells it there are no more items, so it can give what it holds. */
    end() {
      state = operator.return();
    },
    /** Stops it, and drops what it still has to give. */
    close,
    /** Stops it because the pipeline failed. */
    fail(error: unknown) {
      try {
        operator.throw(error);
        close();
      } catch (closeError) {
        // Most rethrow `error`, which the runner is reporting already.
        ignoreError(closeError);
      }
    },
  };
}

/**
 * Starts the operators up to their first `yield`, which reads no item and
 * calls no callback. `where` names the call in the error for an argument that
 * isn't an operator.
 */
export function startSteps(where: string, operators: unknown[]): IStep[] {
  return operators.map((operator, index) => {
    const started: unknown =
      typeof operator === "function" ? operator() : operator;
    if (typeof operator === "function" && isIterator(started)) {
      return createStep(started as IAnyOperator);
    }
    throw new TypeError(
      `${where}: operator ${index + 1} must be an operator, such as Yielded.map(mapper), or a generator function, but got ${describe(operator)}`,
    );
  });
}

/**
 * The first message of an operator made of others, once it has started them:
 * it goes on at the first read, so none of them runs before that.
 */
export const started = { type: "TAP", data: undefined } as const;

/** For a message that isn't one of the protocol's. */
export function unknownMessage(message: never): TypeError {
  return new TypeError(
    `An operator must yield a READ, WRITE, TAP or RESOLVE message, but got ${describe((message as { type?: unknown }).type)} as its type`,
  );
}
