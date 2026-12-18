// The parts of a pipeline: its operators, split at each `Yielded.compose(…)`.
// A part is a run of operators that share a crew.
import type { ICreateOperator, IRunOperator } from "../runner/protocol.ts";
import type { IYieldedOrder } from "../types.ts";
import type { ICrewOptions } from "./crew.ts";

/** What a `Yielded.compose(…)` is made of, as `splitOptions` reads it. */
export type IComposed = {
  operators: ICreateOperator<any>[];
  concurrent: number;
  order: IYieldedOrder;
};

/** Operators with a crew of their own. */
export type IPart = Pick<ICrewOptions, "operators" | "concurrent" | "order">;

/** The composed operators, and what each is made of. */
const composed = new WeakMap<ICreateOperator<any>, IComposed>();

/**
 * An operator that stands for several. It has no generator of its own:
 * `toParts` puts what it is made of in its place.
 */
export function createComposed<TIn, TOut>(
  of: IComposed,
): ICreateOperator<TIn, TOut> {
  const operator: ICreateOperator<TIn, TOut> = () => {
    throw new TypeError(
      "Yielded.compose(…) gives an operator for Yielded(…), Yielded.compose(…) or Yielded.resolve(…): it can't be started by itself",
    );
  };
  composed.set(operator, of);
  return operator;
}

/** What `operator` is made of, if it is a composed one. */
export function composedOf(
  operator: ICreateOperator<any>,
): IComposed | undefined {
  return composed.get(operator);
}

/**
 * Splits operators into parts. Those next to each other share a crew, with
 * the count and order they were given with. A composed one among them is the
 * parts it is made of, with its own count and order, to any depth.
 *
 * It creates each operator, once: a part's copies share what one remembers.
 */
export function toParts(
  { operators, concurrent, order }: IComposed,
  signal: AbortSignal,
): IPart[] {
  const parts: IPart[] = [];
  /** Those since the last composed one. */
  let together: IRunOperator<any>[] = [];
  const endPart = () => {
    if (together.length > 0) {
      parts.push({ operators: together, concurrent, order });
    }
    together = [];
  };
  for (const operator of operators) {
    const inner = composed.get(operator);
    if (inner) {
      endPart();
      parts.push(...toParts(inner, signal));
    } else {
      together.push(operator({ signal, order }));
    }
  }
  endPart();
  return parts;
}
