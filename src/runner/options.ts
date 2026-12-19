// The options of `Yielded(source, …operators, options?)`.
import { unpack } from "../operators/compose.ts";
import { map } from "../operators/map.ts";
import type {
  IYieldedConcurrent,
  IYieldedOptions,
  IYieldedOrder,
} from "../types.ts";
import { toConcurrentCount } from "../utils/count.ts";
import { describe } from "../utils/describe.ts";
import type { ICreateOperator, IRunOperator } from "./protocol.ts";
import { assertIsAbortSignal, isIterator } from "./source.ts";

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
export function splitOptions(rest: unknown[]): {
  operators: ICreateOperator<any>[];
  concurrent: number;
  order: IYieldedOrder;
  signal: AbortSignal;
} {
  const last = rest.at(-1);
  const hasOptions =
    rest.length > 0 && typeof last !== "function" && !isIterator(last);
  // A composed operator is those it is made of, written out.
  const operators = unpack(
    (hasOptions ? rest.slice(0, -1) : rest) as ICreateOperator<any>[],
  );
  // A line needs an operator to start at.
  if (operators.length === 0) operators.push(map((item) => item));
  const options = ((hasOptions ? last : undefined) ?? {}) as IYieldedOptions;
  const [concurrent, order] = toCountAndOrder(options.concurrent);
  const { signal = new AbortController().signal } = options;
  assertIsAbortSignal(signal);
  return { operators, concurrent, order, signal };
}

/**
 * Calls each operator with the options of what it is in. What it returns
 * starts a copy of it, and anything but a function throws a `TypeError` here,
 * when `Yielded(…)` is called: its generator is started only at the first
 * read.
 */
export function createOperators(
  operators: ICreateOperator<any>[],
  options: Parameters<ICreateOperator<any>>[0],
): IRunOperator<any>[] {
  return operators.map((operator) => {
    const run: unknown = operator(options);
    if (typeof run === "function") return run as IRunOperator<any>;
    throw new TypeError(
      `An operator must return a function that starts its generator, but got ${describe(run)}`,
    );
  });
}

const orders: IYieldedOrder[] = ["many-per-step", "one-per-step", "unordered"];

/**
 * Reads the `concurrent` option into a count and an order:
 *
 * - without it, or with a count of 1, one item at a time, which is
 *   "one-per-step": each operator has one item. Another order with a count of
 *   1 is refused, because it would say something that isn't so;
 * - a higher count alone has the order "many-per-step".
 */
function toCountAndOrder(
  concurrent: IYieldedConcurrent = 1,
): [count: number, order: IYieldedOrder] {
  const pair: readonly unknown[] = Array.isArray(concurrent)
    ? concurrent
    : [concurrent];
  const [given, order] = pair as [number, IYieldedOrder?];
  if (order !== undefined && !orders.includes(order)) {
    const names = orders.map((name) => `"${name}"`);
    throw new RangeError(
      `{ concurrent: [count, order] }: order must be one of ${names.join(", ")}, but got ${describe(order)}`,
    );
  }
  const count = toConcurrentCount(given);
  if (count > 1) return [count, order ?? "many-per-step"];
  if (order === undefined || order === "one-per-step") {
    return [count, "one-per-step"];
  }
  throw new RangeError(
    `{ concurrent: [1, "${order}"] }: with a count of 1 the order can only be "one-per-step"`,
  );
}
