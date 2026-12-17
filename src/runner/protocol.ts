// What an operator says to the runner, and what it gets back for it.
import { describe } from "../utils/describe.ts";
import { ignoreError } from "../utils/ignoreError.ts";
import type { IYieldedOptions } from "../types.ts";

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
 * next. Everything it gives, it yields. It is finished when it returns, which
 * gives nothing, and only then: a bare `yield` is an error.
 *
 * When the source ends, the generator is returned at its `READ`, so a
 * `finally` block is where it yields what it still holds. When the pipeline
 * fails, the error is thrown at its `yield` instead.
 */
export type IYieldedOperator<TIn, TOut = TIn> = Generator<
  IYieldedHandleNext<TOut>,
  void,
  TIn
>;

/** The options of the pipeline an operator is in, with every one filled in. */
export type IYieldedOperatorOptions = Required<IYieldedOptions>;

/** Starts one copy of an operator. */
export type IRunOperator<TIn, TOut = TIn> = () => IYieldedOperator<TIn, TOut>;

/**
 * What `Yielded(…)` takes as an operator, and `Yielded.map(mapper)` returns.
 * Each `Yielded(…)` calls it once, so what an operator remembers starts from
 * the beginning every time. What it returns starts a copy of the operator: one
 * in a pipeline, and up to `count` in a `Yielded.concurrent(count, …)`, which
 * share what is declared outside the generator.
 */
export type ICreateOperator<TIn, TOut = TIn> = (
  options: IYieldedOperatorOptions,
) => IRunOperator<TIn, TOut>;

export type IAnyOperator = IYieldedOperator<any, unknown>;
/** What an operator's generator gives: a message, or that it has finished. */
export type IOperatorResult = ReturnType<IAnyOperator["next"]>;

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
