// A block: what `Yielded.compose(…)` gives. It is an operator to the crew it
// is in, and has a crew of its own that does the work.
import type { IRunOperator } from "../runner/protocol.ts";
import type { ICrew } from "./crew.ts";

/** Creates a block's crew. `onReady` is that of `ICrewOptions`. */
type ICreateCrew = (onReady: () => void) => ICrew;

const createCrewOf = Symbol("createCrew");

/**
 * A block as an operator. It isn't a generator: it takes items while it has
 * others, which one that reads an item at a time can't. The crew it is in
 * creates its crew instead (`blockOf`).
 */
export function asBlock<TIn, TOut>(
  createCrew: ICreateCrew,
): IRunOperator<TIn, TOut> {
  const runBlock = (): never => {
    throw new TypeError(
      "A composed operator is run by the pipeline it is in: it can't be started as a generator",
    );
  };
  return Object.assign(runBlock, { [createCrewOf]: createCrew });
}

/** What creates the crew of an operator that is a block. */
export const blockOf = (run: IRunOperator<any>): ICreateCrew | undefined =>
  (run as { [createCrewOf]?: ICreateCrew })[createCrewOf];
