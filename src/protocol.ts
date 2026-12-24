// What an operator says to the runner, and what it gets back for it.
import { describe } from "./utils/error.ts";

export type IYieldedRead = { type: "READ"; data?: undefined };
export type IYieldedWrite<TOut = unknown> = { type: "WRITE"; data: TOut };
/**
 * What an operator yields to the runner:
 *
 * - `READ`: read the next item for me. I get it back.
 * - `WRITE`: give `data` to the next operator, as it is. I'm resumed once it
 *   is taken, and with one item at a time only when the next one is asked
 *   for.
 */
export type IYieldedResult<TOut> = IYieldedRead | IYieldedWrite<TOut>;

/**
 * One step of a pipeline, running: an async generator that yields what it
 * needs next. It reads `TIn` and writes `TOut`. What it needs awaited it
 * awaits itself, an answer of its callback and an item it writes alike:
 * the pipeline gives the next operator what was written, as it is.
 * Everything it gives, it yields. It is finished when it returns, which
 * gives nothing, and only then: a bare `yield` is an error.
 *
 * When the source ends, the generator is returned at its `READ`, so a
 * `finally` block is where it yields what it still holds. When the pipeline
 * fails or is left early it is returned too, and nobody takes what it yields
 * then: no operator is thrown at.
 */
export type IYieldedOperator<TIn, TOut = TIn> = AsyncGenerator<
  IYieldedResult<TOut>,
  void,
  TIn
>;

/** Starts one copy of an operator. */
type IRunOperator<TIn, TOut = TIn> = () => IYieldedOperator<TIn, TOut>;

/**
 * What `Yielded(…)` takes as an operator, and `Yielded.map(mapper)` returns:
 * the function that starts it. `TIn` is what the operator before it writes,
 * and `TOut` what it writes itself. `map` awaits what its mapper returns, so
 * it writes `Awaited` of that.
 *
 * Each `Yielded(…)` calls it once, so what an operator remembers starts from
 * the beginning every time. It returns:
 *
 * - `run`: starts a copy of the operator, one for each item the operator has
 *   at once. The copies share what is declared outside the generator.
 * - `maxConcurrent`: the most copies of it that may run at once, whatever the
 *   pipeline's `concurrent` is. `take` says 1: it counts its items, which
 *   one copy does alone. Without it, as many as the pipeline has. In
 *   "one-per-step" every operator has one copy. It is an integer from 1 to
 *   50: anything else is a `RangeError` when `Yielded` is called, in every
 *   order.
 *
 * @example
 * ```ts
 * // Gives every `step`th item.
 * function every<T>(step: number): ICreateOperator<T> {
 *   return () => {
 *     let index = 0; // once for each `Yielded(…)`
 *     return {
 *       run: async function* () {
 *         while (true) {
 *           const data = yield { type: "READ" };
 *           if (index++ % step === 0) yield { type: "WRITE", data };
 *         }
 *       },
 *     };
 *   };
 * }
 *
 * await Yielded(["a", "b", "c"], every(2)).toArray();
 * // => ["a", "c"]
 * ```
 */
export type ICreateOperator<TIn = unknown, TOut = TIn> = () => {
  run: IRunOperator<TIn, TOut>;
  maxConcurrent?: number;
};

/** An operator is a function, which the pipeline's options aren't. */
function isOperator(value: unknown): value is ICreateOperator<any> {
  return typeof value === "function";
}

export function assertIsOperator(
  method: string,
  value: unknown,
): asserts value is ICreateOperator<any> {
  if (isOperator(value)) return;
  throw new TypeError(
    `${method}: an operator must be a function, as Yielded.map(…) returns, but got ${describe(value)}`,
  );
}

/**
 * What to say of a message that isn't one of the protocol's, or of a bare
 * `yield`. The text only: the error is made where it is thrown, so its
 * stack starts there.
 */
export function unexpectedMessage(message: unknown): string {
  const got = message
    ? `${describe((message as { type?: unknown }).type)} as its type`
    : describe(message);
  return `An operator must yield a READ or WRITE message, but got ${got}`;
}
