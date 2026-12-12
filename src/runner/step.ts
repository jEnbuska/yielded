import { END, type IYieldedHandleNext } from "./protocol.ts";

export type IAnyOperator = Generator<
  IYieldedHandleNext<unknown, boolean>,
  void,
  any
>;
export type IOperatorState = IteratorResult<
  IYieldedHandleNext<unknown, boolean>,
  void
>;

/** What a step wants next: to give an item, to read the source, or nothing. */
type IStepAction = { value: unknown; awaited: boolean } | "read" | "done";

export const over: IteratorReturnResult<undefined> = {
  done: true,
  value: undefined,
};

/**
 * One operator as a step that reads from the step before it. `read` says what
 * the operator wants next, and `give` hands it what was read. The sync, the
 * async and the parallel stage differ only in how they read the source and
 * give an item on.
 */
export function createStep(operator: IAnyOperator, first: IOperatorState) {
  let current = first;
  let delivered = false;
  let sourceDone = false;
  const advance = (state: IOperatorState) => {
    current = state;
    delivered = false;
  };
  return {
    read(): IStepAction {
      while (!current.done) {
        const message = current.value;
        if (!delivered) {
          delivered = true;
          if (message.output) {
            return { value: message.output.value, awaited: message.awaited };
          }
        }
        if (message.more) return sourceDone ? "done" : "read";
        advance(operator.next());
      }
      return "done";
    },
    give(result: IteratorResult<unknown>) {
      if (!result.done) return advance(operator.next(result.value));
      sourceDone = true;
      const asked = !current.done && current.value.end;
      advance(asked ? operator.next(END) : over);
    },
    /** Closes the operator, and says whether the source still needs closing. */
    close(): boolean {
      operator.return();
      return !sourceDone;
    },
  };
}
