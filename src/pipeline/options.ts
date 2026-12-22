import { composedParts } from "../operators/compose.ts";
import { map } from "../operators/map.ts";
import {
  type IYieldedConcurrent,
  type IYieldedOptions,
  type IYieldedOrder,
  YIELDED_ORDERS,
} from "../types.ts";
import { describe } from "../utils/error.ts";
import { assertIsOperator, type ICreateOperator } from "../protocol.ts";
import { isIterator } from "../utils/iterable.ts";

export type SplitYieldedOptions = {
  operators: ICreateOperator<any>[];
  concurrent: number;
  order: IYieldedOrder;
  signal: AbortSignal;
};
/**
 * Splits what comes after the source into the
 * operators and the options, with what an option is when it isn't given:
 *
 * - `concurrent`: 1, and with it the `order` "one-per-step";
 * - `signal`: one of its own that nothing aborts. A shared one would hold on
 *   to the listener of each pipeline that isn't read to its end.
 *
 * The options are the last argument, when it isn't an operator. A generator
 * isn't either: it's an operator that was started, which can't be started.
 */
export function splitYieldedArgs(
  rest: (ICreateOperator<any> | IYieldedOptions)[],
): SplitYieldedOptions {
  const last = rest.at(-1);
  const options = getOptions(last);
  // Everything else is an operator, and so is the last argument when it
  // isn't the options.
  const given = isOptions(last) ? rest.slice(0, -1) : rest;
  const operators = given.flatMap(unpackComposed);
  if (!operators.length) {
    operators.push(map((item: unknown) => item));
  }
  return { ...options, operators };
}

function getOptions(arg: ICreateOperator<any> | IYieldedOptions | undefined): {
  signal: AbortSignal;
  concurrent: number;
  order: IYieldedOrder;
} {
  const { signal = new AbortController().signal, concurrent } =
    (isOptions(arg) ? arg : undefined) ?? {};
  assertIsAbortSignal(signal);
  return { signal, ...asCountAndOrder(concurrent) };
}

/**
 * The `signal` option is an `AbortSignal`. Anything else but `undefined`
 * throws a `TypeError` when `Yielded` is called.
 */
function assertIsAbortSignal(signal: unknown): asserts signal is AbortSignal {
  if (signal instanceof AbortSignal) return;
  throw new TypeError(
    `Yielded(source, { signal }): signal must be an AbortSignal or undefined, but got ${describe(signal)}`,
  );
}

/**
 * The last argument is the options when it is an object: an operator is a
 * function. A generator isn't the options: it's an operator that was started.
 */
function isOptions(arg: unknown): arg is IYieldedOptions | undefined | null {
  if (arg == null) return true;
  return typeof arg === "object" && !isIterator(arg);
}

/**
 * Reads the `concurrent` option into a concurrent and an order:
 *
 * - without it, or with a concurrent of 1, one item at a time, which is
 *   "one-per-step": each operator has one item. Another order with a concurrent of
 *   1 is refused, because it would say something that isn't so;
 * - a higher concurrent alone has the order "many-per-step".
 */
function asCountAndOrder(arg: IYieldedConcurrent = 1): {
  concurrent: number;
  order: IYieldedOrder;
} {
  const pair: readonly unknown[] = Array.isArray(arg) ? arg : [arg];
  const [given, order] = pair as [number, IYieldedOrder?];
  if (order !== undefined && !YIELDED_ORDERS.includes(order)) {
    const names = YIELDED_ORDERS.map((name) => `"${name}"`);
    throw new RangeError(
      `{ concurrent: [count, order] }: order must be one of ${names.join(", ")}, but got ${describe(order)}`,
    );
  }
  const concurrent = asConcurrentCount(given);
  if (concurrent > 1) return { concurrent, order: order ?? "many-per-step" };
  if (order === undefined || order === "one-per-step") {
    return { concurrent, order: "one-per-step" };
  }
  throw new RangeError(
    `{ concurrent: [1, "${order}"] }: with a count of 1 the order can only be "one-per-step"`,
  );
}

const MAX_CONCURRENT = 50;

/**
 * Validates the count of the `concurrent` option: an integer from 1 to
 * 50. Anything else, a fraction or a string included, throws a `RangeError`.
 */
function asConcurrentCount(count: number): number {
  if (!Number.isInteger(count) || count < 1 || count > MAX_CONCURRENT) {
    throw new RangeError(
      `{ concurrent }: the count must be an integer from 1 to ${MAX_CONCURRENT}, but got ${describe(count)}`,
    );
  }
  return count;
}

function unpackComposed(
  operator: ICreateOperator<any> | IYieldedOptions,
): ICreateOperator<any>[] {
  assertIsOperator("Yielded(source, …operators, options?)", operator);
  const packed = composedParts.get(operator);
  if (packed) return packed.flatMap(unpackComposed);
  return [operator];
}
