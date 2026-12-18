import { runBlock } from "../crews/block.ts";
import { startCrew } from "../crews/crew.ts";
import { splitOptions } from "../runner/options.ts";
import type { ICreateOperator } from "../runner/protocol.ts";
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
 * The copies share what an operator remembers, such as what `take` has left
 * or an `index`, but it sees the items in the order they get to it. An
 * operator gets that order in its options, and `batch` and `takeWhile` refuse
 * all but "one-per-step".
 */
export function compose<TIn, TOut>(
  ...rest: unknown[]
): ICreateOperator<TIn, TOut> {
  const { operators, concurrent, order } = splitOptions(rest);
  for (const operator of operators) {
    assertIsCallback("compose", "operator", operator);
  }
  // Of the options of what it is in, its signal is for the operators in it,
  // and its order only says what theirs is.
  return function createCompose(options) {
    const { signal, order: outer, concurrent: runners } = options;
    // A runner stays with it while it has an item (`crews/line.ts`). The only
    // one would then never bring it a second item, or never take one out.
    if (concurrent > 1 && runners === 1) {
      throw new TypeError(
        `compose: { concurrent: ${concurrent} } needs more than one runner around it, but it is run by one, which stays with it while it has an item. Give the pipeline or the compose around it a concurrent of 2 or more, in an order other than "unordered"`,
      );
    }
    // Each runner of an unordered crew has its own copy of all that is in
    // it, so nothing in it gets its items in order, whatever its own order.
    const inner = outer === "unordered" ? outer : order;
    // Once, so that the copies share what an operator remembers.
    const copies = operators.map((operator) =>
      operator({
        signal,
        order: inner,
        concurrent: inner === "unordered" ? 1 : concurrent,
        isComposedForOne: options.isComposedForOne || runners === 1,
      }),
    );
    return function* runCompose(self) {
      const { onReady } = self;
      const crew = startCrew({
        operators: copies,
        concurrent,
        order,
        onReady,
      });
      yield* runBlock(crew, self);
    };
  };
}
