import { runBlock, type ICrew } from "../blocks/block.ts";
import { createLine } from "../blocks/line.ts";
import { createPool } from "../blocks/pool.ts";
import { splitOptions } from "../runner/options.ts";
import type { ICreateOperator, IRunOperator } from "../runner/protocol.ts";
import type { IYieldedComposeOptions, IYieldedOrder } from "../types.ts";
import { assertIsCallback } from "../utils/callback.ts";
import { toConcurrentCount } from "../utils/count.ts";
import { describe } from "../utils/describe.ts";
import { map } from "./map.ts";

type ICreateCrew = (
  operators: IRunOperator<any>[],
  count: number,
  onReady: () => void,
) => ICrew;

const crews: Record<IYieldedOrder, ICreateCrew> = {
  none: (operators, count, onReady) =>
    createPool(operators, count, false, onReady),
  output: (operators, count, onReady) =>
    createPool(operators, count, true, onReady),
  steps: (operators, count, onReady) =>
    createLine(operators, count, false, onReady),
  "one-per-step": (operators, count, onReady) =>
    createLine(operators, count, true, onReady),
};

/**
 * `Yielded.compose(…operators, { concurrent, order })`: an operator like any
 * other, made of several, which takes what the first of them takes and gives
 * what the last one gives. It works on up to `concurrent` items at once, and
 * `order` says in which order they go on (`src/blocks/`).
 *
 * Anything can run in it. The copies share what an operator remembers, such as
 * what `take` has left or an `index`, but it sees the items in the order they
 * get to it.
 */
export function compose<TIn, TOut>(
  ...rest: unknown[]
): ICreateOperator<TIn, TOut> {
  const { operators, options } = splitOptions<IYieldedComposeOptions>(rest);
  const order = toOrder(options?.order);
  // Its operators are the limit there, unless a lower one is given.
  const usual = order === "one-per-step" ? Infinity : 1;
  const count =
    options?.concurrent === undefined
      ? usual
      : toConcurrentCount(options.concurrent);
  for (const operator of operators) {
    assertIsCallback("compose", "operator", operator);
  }
  // A runner needs an operator to start at.
  if (operators.length === 0) operators.push(map((item) => item));

  return function createCompose(pipelineOptions) {
    // Once, so that the copies share what an operator remembers.
    const copies = operators.map((operator) => operator(pipelineOptions));
    return function* runCompose(self) {
      yield* runBlock(crews[order](copies, count, self.onReady), self);
    };
  };
}

function toOrder(order: IYieldedOrder = "none"): IYieldedOrder {
  if (Object.hasOwn(crews, order)) return order;
  const orders = Object.keys(crews).map((name) => `"${name}"`);
  throw new RangeError(
    `{ order }: order must be one of ${orders.join(", ")}, but got ${describe(order)}`,
  );
}
