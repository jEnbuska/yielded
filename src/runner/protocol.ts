// What an operator says to the runner, and what it gets back for it.
import { describe } from "../utils/describe.ts";
import { ignoreError } from "../utils/ignoreError.ts";
import type { IYieldedOrder } from "../types.ts";

/** Read the next item for me. I get it back. */
type ReadOperator = { type: "READ" };
/**
 * Give `data` to the next operator. A `Promise` is awaited first, so the next
 * operator gets what it resolves to. I'm resumed when it asks for more.
 */
type WriteOperator<T> = { type: "WRITE"; data: T | PromiseLike<T> };
/**
 * `data` is what a callback gave me, which may be a `Promise`. I get back
 * what it resolves to, or `data` itself, at once, if it isn't one.
 */
type ResolveOperator<T> = { type: "RESOLVE"; data: T };

/** What an operator yields to the runner. */
export type IYieldedHandleNext<TOut> =
  | ReadOperator
  | WriteOperator<TOut>
  | ResolveOperator<any>;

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

/**
 * What an operator gets of the options of the pipeline it is in: its signal,
 * and the order it runs in, so that one that can't work in an order can
 * refuse it (`assertIsOnePerStep`). `order` is that of the pipeline or the
 * `compose` around it: one item at a time is "one-per-step", and all that is
 * in an "unordered" one is "unordered". `concurrent` is how many runners run
 * the operator: the count of the pipeline or the `compose` around it, and 1
 * in an "unordered" one, where each runner has its own copy of it.
 * `isComposedForOne` says that it is in a `compose` that one runner runs, or
 * in one inside such a `compose`: an operator that can give more items than
 * it gets refuses that (`assertIsNotComposedForOne`).
 */
type IYieldedOperatorOptions = {
  signal: AbortSignal;
  order: IYieldedOrder;
  concurrent: number;
  isComposedForOne: boolean;
};

/**
 * Wait, for an item if `wantsItem`, or until something inside goes on. I get
 * the item or the end, or `undefined` if it isn't there yet. `isIdle` says that
 * there is nothing in work inside. Only a block says this, so it isn't among
 * the messages for everyone.
 */
type IWaitOperator = { type: "WAIT"; wantsItem: boolean; isIdle: boolean };

/** How a block and the runner it is in reach each other, between messages. */
export type IOperatorSelf = {
  /** The block calls this at once when something in it can go on. */
  onReady(): void;
  /**
   * The runner calls this when it's the block's turn: one of its own runners
   * goes on. It gives `true` if the block has something to say after that.
   */
  goOn?(): boolean;
  /** A block that holds an item to give: whether it takes one now. */
  canTake?(): boolean;
  /** Gives it that item, which goes to what is in it without resuming it. */
  accept?(input: IOperatorInput): void;
};

/** Starts one copy of an operator. Only a block needs `self`. */
export type IRunOperator<TIn, TOut = TIn> = (
  self: IOperatorSelf,
) => Generator<IYieldedHandleNext<TOut> | IWaitOperator, void, TIn>;

/**
 * What `Yielded(…)` takes as an operator, and `Yielded.map(mapper)` returns.
 * Each `Yielded(…)` calls it once, so what an operator remembers starts from
 * the beginning every time. What it returns starts a copy of the operator: one
 * in a pipeline, and up to `concurrent` in a `Yielded.compose(…, { concurrent })`, which
 * share what is declared outside the generator.
 */
export type ICreateOperator<TIn, TOut = TIn> = (
  options: IYieldedOperatorOptions,
) => IRunOperator<TIn, TOut>;

export type IAnyOperator = ReturnType<IRunOperator<any, any>>;
/** What an operator's generator gives: a message, or that it has finished. */
export type IOperatorResult = ReturnType<IAnyOperator["next"]>;

/** What an operator is given: an item, or that there are no more. */
export type IOperatorInput = IteratorResult<unknown, undefined>;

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
    `An operator must yield a READ, WRITE or RESOLVE message, but got ${got}`,
  );
}
