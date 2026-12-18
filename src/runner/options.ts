// The options of `Yielded(source, …operators, options?)` and of
// `Yielded.compose(…operators, options?)`.
import { toCountAndOrder } from "../crews/crew.ts";
import { map } from "../operators/map.ts";
import type { IYieldedOptions, IYieldedOrder } from "../types.ts";
import type { ICreateOperator } from "./protocol.ts";
import { assertIsAbortSignal, isIterator } from "./source.ts";

/**
 * Splits what comes after the source, or all that `compose` gets, into the
 * operators and the options, with what an option is when it isn't given:
 *
 * - `concurrent`: 1, and with it the `order` "many-per-step";
 * - `signal`: one of its own that nothing aborts. A shared one would hold on
 *   to the listener of each pipeline that isn't read to its end.
 *
 * The options are the last argument, when it isn't an operator. A generator
 * isn't either: it's an operator that was started, which can't be started.
 */
export function splitOptions(rest: unknown[]): {
  operators: ICreateOperator<any>[];
  concurrent: number;
  order: IYieldedOrder;
  signal: AbortSignal;
} {
  const last = rest.at(-1);
  const hasOptions =
    rest.length > 0 && typeof last !== "function" && !isIterator(last);
  const operators = (
    hasOptions ? rest.slice(0, -1) : rest
  ) as ICreateOperator<any>[];
  // A crew needs an operator to start at.
  if (operators.length === 0) operators.push(map((item) => item));
  const options = ((hasOptions ? last : undefined) ?? {}) as IYieldedOptions;
  const [concurrent, order] = toCountAndOrder(options.concurrent);
  const { signal = new AbortController().signal } = options;
  assertIsAbortSignal(signal);
  return { operators, concurrent, order, signal };
}
