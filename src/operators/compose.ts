import { runBlock } from "../crews/block.ts";
import { startCrew, toCountAndOrder } from "../crews/crew.ts";
import { splitOptions } from "../runner/options.ts";
import type { ICreateOperator } from "../runner/protocol.ts";
import type { IYieldedComposeOptions } from "../types.ts";
import { assertIsCallback } from "../utils/callback.ts";

/**
 * `Yielded.compose(…operators, { concurrent })`: an operator like any other,
 * made of several, which takes what the first of them takes and gives what the
 * last one gives. `concurrent` is how many items it works on at once, or that
 * with the order they go on in, `[count, order]`.
 *
 * It has a crew, as a pipeline has (`src/crews/`), and is an operator to the
 * one it is in.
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

  return function createCompose(pipelineOptions) {
    // Once, so that the copies share what an operator remembers.
    const copies = operators.map((operator) => operator(pipelineOptions));
    return function* runCompose(self) {
      const { onReady } = self;
      const crew = startCrew({ operators: copies, count, order, onReady });
      yield* runBlock(crew, self);
    };
  };
}
