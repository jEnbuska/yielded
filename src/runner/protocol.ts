// What an operator says to the runner, and what it gets back for it.
import { describe } from "../utils/describe.ts";
import { ignoreError } from "../utils/ignoreError.ts";
import type { IYieldedOrder } from "../types.ts";

/** Read the next item for me. I get it back. */
type ReadOperator = { type: "READ" };
/**
 * Give `data` to the next operator. I'm resumed once it is taken. A `Promise`
 * is awaited first, so the next operator reads what it resolves to:
 * `Awaited<T>`.
 */
type WriteOperator<T> = { type: "WRITE"; data: T };

/** What an operator yields to the runner. */
export type IYieldedHandleNext<TOut> = ReadOperator | WriteOperator<TOut>;

/**
 * One step of a pipeline, running: an async generator that yields what it
 * needs next. It reads `TIn` and writes `TOut`, which may be a `Promise`: an
 * answer it needs itself, such as a predicate's, it awaits. Everything it
 * gives, it yields. It is finished when it returns, which gives nothing, and
 * only then: a bare `yield` is an error.
 *
 * When the source ends, the generator is returned at its `READ`, so a
 * `finally` block is where it yields what it still holds. When the pipeline
 * fails, the error is thrown at its `yield` instead.
 */
export type IYieldedOperator<TIn, TOut = TIn> = AsyncGenerator<
  IYieldedHandleNext<TOut>,
  void,
  TIn
>;

/**
 * What an operator gets of the options of the pipeline it is in: its signal,
 * and the order it runs in, so that one that can't work in an order can
 * refuse it (`assertIsOnePerStep`). `order` is that of the pipeline or the
 * `compose` around it: one item at a time is "one-per-step", and all that is
 * in an "unordered" one is "unordered". `concurrent` is how many runners run
 * the operator: the count of the pipeline or the `compose` around it, and 1
 * in an "unordered" one, where each runner has its own copy of it.
 */
type IYieldedOperatorOptions = {
  signal: AbortSignal;
  order: IYieldedOrder;
  concurrent: number;
};

/** Starts one copy of an operator. */
export type IRunOperator<TIn, TOut = TIn> = () => IYieldedOperator<TIn, TOut>;

/**
 * What `Yielded(…)` takes as an operator, and `Yielded.map(mapper)` returns.
 * `TIn` is what the operator before it writes, which its generator reads
 * awaited, and `TOut` what it writes itself, which may be a `Promise`.
 * Each `Yielded(…)` calls it once, so what an operator remembers starts from
 * the beginning every time. What it returns starts a copy of the operator:
 * one for each item an operator has at once, which share what is declared
 * outside the generator.
 */
export type ICreateOperator<TIn, TOut = TIn> = (
  options: IYieldedOperatorOptions,
) => IRunOperator<Awaited<TIn>, TOut>;

export type IAnyOperator = IYieldedOperator<any, any>;
/** What an operator's generator gives: a message, or that it has finished. */
export type IOperatorResult = IteratorResult<IYieldedHandleNext<unknown>, void>;

/** What an operator is given: an item, or that there are no more. */
export type IOperatorInput = IteratorResult<unknown, undefined>;

/** The generators that were stopped: closed or failed, not ended. */
const stopping = new WeakSet<IAnyOperator>();
/**
 * Whether a generator was stopped. A `return()` alone doesn't say: it is
 * also how one is told that no more items come, and then it gives what it
 * holds. One made of others, as `compose` is, has work to do for that, and
 * must not begin it when nobody gets to what it has.
 */
export const isStopping = (operator: IAnyOperator) => stopping.has(operator);

/**
 * Stops an operator, and drops what it still has to give. One that is in the
 * middle of a callback stops once that has answered.
 */
export async function close(operator: IAnyOperator) {
  stopping.add(operator);
  try {
    // One that yields in a `finally` block takes more than one return.
    while (!(await operator.return()).done);
  } catch (error) {
    // It is closed because nobody needs what it has, its error included.
    ignoreError(error);
  }
}

/** Stops an operator because the pipeline failed. */
export async function fail(operator: IAnyOperator, error: unknown) {
  stopping.add(operator);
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
