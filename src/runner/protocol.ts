// What an operator says to the runner, and what it gets back for it.
import { describe, ignoreError } from "../utils/error.ts";
import type { IYieldedOrder } from "../types.ts";

export type IYieldedRead = { type: "READ"; data?: undefined };
export type IYieldedWrite<TOut = unknown> = { type: "WRITE"; data: TOut };
/**
 * What an operator yields to the runner:
 *
 * - `READ`: read the next item for me. I get it back.
 * - `WRITE`: give `data` to the next operator. I'm resumed once it is taken.
 *   A `Promise` is awaited first, so the next operator reads what it
 *   resolves to: `Awaited<TOut>`.
 */
export type IYieldedResult<TOut> = IYieldedRead | IYieldedWrite<TOut>;

/**
 * One step of a pipeline, running: an async generator that yields what it
 * needs next. It reads `TIn` and writes `TOut`. What it needs awaited it
 * awaits itself, an answer of its callback and an item it writes alike:
 * the pipeline gives the next operator what was written, as it is.
 * Everything it gives, it yields. It is finished when it returns, which gives nothing, and
 * only then: a bare `yield` is an error.
 *
 * When the source ends, the generator is returned at its `READ`, so a
 * `finally` block is where it yields what it still holds. When the pipeline
 * fails, the error is thrown at its `yield` instead.
 */
export type IYieldedOperator<TIn, TOut = TIn> = AsyncGenerator<
  IYieldedResult<TOut>,
  void,
  TIn
>;

/** Starts one copy of an operator. */
export type IRunOperator<TIn, TOut = TIn> = () => IYieldedOperator<TIn, TOut>;

/**
 * What `Yielded(…)` takes as an operator, and `Yielded.map(mapper)` returns:
 * the function that starts it, with the limits it has. `TIn` is what the
 * operator before it writes, and `TOut` what it writes itself. `map` awaits
 * what its mapper returns, so it writes `Awaited` of that.
 *
 * - `init`: each `Yielded(…)` calls it once, so what an operator remembers
 *   starts from the beginning every time. What it returns starts a copy of
 *   the operator: one for each item an operator has at once, which share
 *   what is declared outside the generator. It gets two of the options of
 *   the pipeline it is in: its signal, and the order it runs in, so that one
 *   that can't work in an order can refuse it (`assertIsOneCopy`). One
 *   item at a time is "one-per-step".
 * - `concurrent`: the most copies of it that may run at once, whatever the
 *   pipeline's `concurrent` is. `take` says 1: it counts its items, which
 *   one copy does alone. Without it, as many as the pipeline has. Only
 *   "many-per-step" doesn't limit by it yet.
 */
export type ICreateOperator<TIn = unknown, TOut = TIn> = {
  init: (options: {
    signal: AbortSignal;
    order: IYieldedOrder;
  }) => IRunOperator<TIn, TOut>;
  concurrent?: number;
};

/** An operator has an `init` function, which the pipeline's options don't. */
export function isOperator(value: unknown): value is ICreateOperator<any> {
  if (typeof value !== "object" || value === null) return false;
  return typeof (value as ICreateOperator<any>).init === "function";
}

export function assertIsOperator(
  method: string,
  value: unknown,
): asserts value is ICreateOperator<any> {
  if (isOperator(value)) return;
  throw new TypeError(
    `${method}: an operator must be an object with an init function, as Yielded.map(…) returns, but got ${describe(value)}`,
  );
}

/**
 * Stops an operator, and drops what it still has to give. One that is in the
 * middle of a callback stops once that has answered.
 */
export async function close(operator: IYieldedOperator<any>) {
  try {
    // One that yields in a `finally` block takes more than one return.
    for (;;) {
      const answer = await operator.return();
      if (answer.done) return;
    }
  } catch (error) {
    // It is closed because nobody needs what it has, its error included.
    ignoreError(error);
  }
}

/** Stops an operator because the pipeline failed. */
export async function fail(operator: IYieldedOperator<any>, error: unknown) {
  try {
    await operator.throw(error);
  } catch (closeError) {
    // Most rethrow `error`, which is being reported already.
    ignoreError(closeError);
  }
  await close(operator);
}

/** For a message that isn't one of the protocol's, or a bare `yield`. */
export function unexpectedMessage(message: unknown): TypeError {
  const got = message
    ? `${describe((message as { type?: unknown }).type)} as its type`
    : describe(message);
  return new TypeError(
    `An operator must yield a READ or WRITE message, but got ${got}`,
  );
}
