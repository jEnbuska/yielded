// What an operator says to the runner, and what it gets back for it.
import { describe } from "../utils/describe.ts";
import { ignoreError } from "../utils/ignoreError.ts";

/** Read the next item for me. I get it back. */
type ReadOperator = { type: "READ" };
/** Give `data` to the next operator. I'm resumed when it asks for more. */
type WriteOperator<T> = { type: "WRITE"; data: T };
/** Await `data`. I get back what it resolves to. */
type ResolveOperator<T> = { type: "RESOLVE"; data: T };
/**
 * `data` is what a callback gave me. I get it back as it is, or what it
 * resolves to when I'm inside `Yielded.resolve(operator)`.
 */
type TapOperator = { type: "TAP"; data: unknown };

/** What an operator yields to the runner. */
export type IYieldedHandleNext<TOut> =
  | ReadOperator
  | WriteOperator<TOut>
  | ResolveOperator<any>
  | TapOperator;

/**
 * One step of a pipeline, running: a sync generator that yields what it needs
 * next. It is finished when it returns, and only then: a bare `yield` is an
 * error.
 *
 * When the source ends, the generator is returned at its `READ`, so a
 * `finally` block is where it gives what it still holds: by returning a last
 * `WRITE`, or by yielding. When the pipeline fails, the error is thrown at
 * its `yield` instead.
 */
export type IYieldedOperator<TIn, TOut = TIn> = Generator<
  IYieldedHandleNext<TOut>,
  void | WriteOperator<TOut>,
  TIn
>;

/**
 * What `Yielded(…)` takes as an operator: a function that starts one. A
 * pipeline calls it once, and `Yielded.parallel(count, …)` up to `count`
 * times, once for each item it has in flight. It gets the pipeline's signal,
 * which is never aborted when the pipeline was given none.
 */
export type ICreateOperator<TIn, TOut = TIn> = (
  signal: AbortSignal,
) => IYieldedOperator<TIn, TOut>;

export type IAnyOperator = IYieldedOperator<any, unknown>;
/** What an operator's generator gave last, or `undefined` if it has to go on. */
export type IOperatorResult = ReturnType<IAnyOperator["next"]> | undefined;

/** What an operator is given: an item, or that there are no more. */
export type IOperatorInput = IteratorResult<unknown, undefined>;
/** For one that wrote an item, and is asked for the next. */
export const goOn: IOperatorInput = { done: false, value: undefined };

/** Stops an operator, and drops what it still has to give. */
export function close(operator: IAnyOperator) {
  // One that yields in a `finally` block takes more than one return.
  while (!operator.return().done);
}

/** Stops an operator because the pipeline failed. */
export function fail(operator: IAnyOperator, error: unknown) {
  try {
    operator.throw(error);
    close(operator);
  } catch (closeError) {
    // Most rethrow `error`, which is being reported already.
    ignoreError(closeError);
  }
}

/** For a message that isn't one of the protocol's, or a bare `yield`. */
export function unexpectedMessage(message: unknown): TypeError {
  const got = message
    ? `${describe((message as { type?: unknown }).type)} as its type`
    : describe(message);
  return new TypeError(
    `An operator must yield a READ, WRITE, TAP or RESOLVE message, but got ${got}`,
  );
}
