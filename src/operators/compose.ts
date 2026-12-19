import type { ICreateOperator } from "../runner/protocol.ts";
import { assertIsCallback } from "../utils/callback.ts";
import { describe } from "../utils/describe.ts";

/** The operators each composed operator is made of. */
const parts = new WeakMap<ICreateOperator<any>, ICreateOperator<any>[]>();

/**
 * `Yielded.compose(…operators)`: an operator like any other from the
 * outside, made of several, which takes what the first of them takes and
 * gives what the last one gives. It is a name for them, and nothing else:
 * a pipeline runs it as its operators written out (`unpack`), so it has no
 * options. How many items are in work at once, and in which order, is the
 * pipeline's `concurrent`.
 */
export function compose<TIn, TOut>(
  ...operators: unknown[]
): ICreateOperator<TIn, TOut> {
  const last = operators.at(-1);
  if (last !== null && typeof last === "object") {
    throw new TypeError(
      `compose: it takes only operators, but its last argument is ${describe(last)}. { concurrent } is an option of the pipeline: Yielded(source, …operators, { concurrent })`,
    );
  }
  for (const operator of operators) {
    assertIsCallback("compose", "operator", operator);
  }
  const createCompose: ICreateOperator<TIn, TOut> = () => {
    throw new TypeError(
      "A composed operator is run by the pipeline it is in, as the operators it is made of: it can't be created by itself",
    );
  };
  parts.set(createCompose, operators as ICreateOperator<any>[]);
  return createCompose;
}

/**
 * The operators as a pipeline runs them: each composed one is replaced by
 * those it is made of, however deep.
 */
export const unpack = (
  operators: ICreateOperator<any>[],
): ICreateOperator<any>[] =>
  operators.flatMap((operator) => {
    const inside = parts.get(operator);
    return inside ? unpack(inside) : [operator];
  });
