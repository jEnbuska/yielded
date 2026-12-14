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

/**
 * Something a pipeline pulls items from: its input, one of its operators, or
 * a whole pipeline. `close` of an operator closes only that operator, and
 * `close` of an input or a pipeline closes all of it.
 */
export type ISyncPulled = { next(): IResult; close(): void };
export type IAsyncPulled = {
  next(): IResult | Promise<IResult>;
  close(): unknown;
};

/** What a step wants next: to give an item, to be given one, or nothing. */
type IStepAction = { value: unknown; awaited: boolean } | "read" | "done";

export const over: IteratorReturnResult<undefined> = {
  done: true,
  value: undefined,
};

export type IStep = ReturnType<typeof createStep>;

/**
 * One operator, started up to its first `yield`, as the runner reads it.
 * `read` says what the operator wants next, and `give` hands it what was
 * pulled for it. A sync pipeline and the stages of an async one differ
 * only in how they pull and give an item on.
 */
export function createStep(operator: IAnyOperator) {
  let current: IOperatorState = operator.next();
  /** Whether the runner awaits what this operator gives: `Yielded.await()`. */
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
          if (message.output) {
            return { value: message.output.value, awaited: message.awaited };
          }
        }
        if (message.more) return inputDone ? "done" : "read";
        advance(operator.next());
      }
      return "done";
    },
    give(result: IResult) {
      if (!result.done) return advance(operator.next(result.value));
      inputDone = true;
      const asked = !current.done && current.value.end;
      advance(asked ? operator.next(END) : over);
    },
    /**
     * Closes the operator, once. It says whether what the operator pulled
     * from still has items, and so needs closing too.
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
