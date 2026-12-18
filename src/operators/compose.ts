import { createComposed } from "../crews/parts.ts";
import { splitOptions } from "../runner/options.ts";
import type { ICreateOperator } from "../runner/protocol.ts";
import { assertIsCallback } from "../utils/callback.ts";

/**
 * `Yielded.compose(…operators, { concurrent })`: an operator like any other,
 * made of several, which takes what the first of them takes and gives what the
 * last one gives. `concurrent` is how many items it works on at once, or that
 * with the order they go on in, `[count, order]`.
 *
 * It has no generator of its own: it says which operators share a crew, with
 * what count and order (`src/crews/parts.ts`). The pipeline puts them in its
 * place, so they are never copied, whatever is around them.
 *
 * The copies of an operator in it share what that remembers, such as what
 * `take` has left or an `index`, but it sees the items in the order they get
 * to it. An operator gets that order in its options, and `batch` and
 * `takeWhile` refuse all but "one-per-step".
 */
export function compose<TIn, TOut>(
  ...rest: unknown[]
): ICreateOperator<TIn, TOut> {
  const { operators, concurrent, order } = splitOptions(rest);
  for (const operator of operators) {
    assertIsCallback("compose", "operator", operator);
  }
  return createComposed({ operators, concurrent, order });
}
