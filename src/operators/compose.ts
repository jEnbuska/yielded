import {
  assertIsOperator,
  isOperator,
  type ICreateOperator,
} from "../runner/protocol.ts";
import { describe } from "../utils/error.ts";

/** The operators each composed operator is made of. */
export const composedParts = new WeakMap<
  ICreateOperator<any>,
  ICreateOperator<any>[]
>();

/**
 * `Yielded.compose(…operators)`: an operator like any other from the
 * outside, made of several, which takes what the first of them takes and
 * gives what the last one gives. It is a name for them, and nothing else:
 * a pipeline runs it as its operators written out (`unpack`), so it has no
 * options. How many items are in work at once, and in which order, is the
 * pipeline's `concurrent`.
 */
export function compose<TIn, TOut>(
  ...operators: ICreateOperator<any>[]
): ICreateOperator<TIn, TOut> {
  const last = operators.at(-1);
  // The options are an object too, but not an operator.
  if (last !== null && typeof last === "object" && !isOperator(last)) {
    throw new TypeError(
      `compose: it takes only operators, but its last argument is ${describe(last)}. { concurrent } is an option of the pipeline: Yielded(source, …operators, { concurrent })`,
    );
  }
  for (const operator of operators) {
    assertIsOperator("compose(…operators)", operator);
  }
  const composed: ICreateOperator<TIn, TOut> = {
    init: function initCompose() {
      throw new TypeError(
        "A composed operator is run by the pipeline it is in, as the operators it is made of: it can't be created by itself",
      );
    },
  };
  composedParts.set(composed, operators);
  return composed;
}
