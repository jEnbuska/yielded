import { runBlock } from "../blocks/block.ts";
import { createLine } from "../blocks/line.ts";
import { createPool } from "../blocks/pool.ts";
import { splitOptions } from "../runner/options.ts";
import type { ICreateOperator } from "../runner/protocol.ts";
import type {
  IYieldedComposeOptions,
  IYieldedConcurrent,
  IYieldedOrder,
} from "../types.ts";
import { assertIsCallback } from "../utils/callback.ts";
import { toConcurrentCount } from "../utils/count.ts";
import { describe } from "../utils/describe.ts";
import { map } from "./map.ts";

const crews = {
  none: createPool,
  output: createPool,
  steps: createLine,
  "one-per-step": createLine,
};

/**
 * `Yielded.compose(…operators, { concurrent })`: an operator like any other,
 * made of several, which takes what the first of them takes and gives what the
 * last one gives. `concurrent` is how many items it works on at once, or that
 * with the order they go on in, `[count, order]` (`src/blocks/`).
 *
 * Anything can run in it. The copies share what an operator remembers, such as
 * what `take` has left or an `index`, but it sees the items in the order they
 * get to it.
 */
export function compose<TIn, TOut>(
  ...rest: unknown[]
): ICreateOperator<TIn, TOut> {
  const { operators, options } = splitOptions<IYieldedComposeOptions>(rest);
  const [count, order] = toCountAndOrder(options?.concurrent);
  for (const operator of operators) {
    assertIsCallback("compose", "operator", operator);
  }
  // A runner needs an operator to start at. A pipeline with no operators
  // makes a block of none.
  if (operators.length === 0) operators.push(map((item) => item));

  return function createCompose(pipelineOptions) {
    // Once, so that the copies share what an operator remembers.
    const copies = operators.map((operator) => operator(pipelineOptions));
    return function* runCompose(self) {
      const { onReady } = self;
      const crew = crews[order]({ operators: copies, count, order, onReady });
      yield* runBlock(crew, self);
    };
  };
}

/** A count alone has the order "none". */
function toCountAndOrder(
  concurrent: IYieldedConcurrent = 1,
): [count: number, order: IYieldedOrder] {
  const pair: readonly unknown[] = Array.isArray(concurrent)
    ? concurrent
    : [concurrent];
  const [count, order = "none"] = pair as [number, IYieldedOrder?];
  if (Object.hasOwn(crews, order)) return [toConcurrentCount(count), order];
  const orders = Object.keys(crews).map((name) => `"${name}"`);
  throw new RangeError(
    `{ concurrent: [count, order] }: order must be one of ${orders.join(", ")}, but got ${describe(order)}`,
  );
}
