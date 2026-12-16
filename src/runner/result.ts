// What `Yielded(…)` returns: the pipeline, which is an async iterator, with
// the resolvers as its methods.
import {
  toArray,
  toLast,
  toReversed,
  toSet,
  toSorted,
  toSortedIncrementally,
} from "../resolvers/collect.ts";
import {
  count,
  groupBy,
  maxBy,
  minBy,
  reduce,
  sumBy,
} from "../resolvers/fold.ts";
import { every, find, first, last, some } from "../resolvers/pick.ts";
import { consume, forEach } from "../resolvers/run.ts";
import { ignoreError } from "../utils/ignoreError.ts";

const resolvers = {
  toArray,
  toSet,
  toSorted,
  toSortedIncrementally,
  toReversed,
  toLast,
  first,
  last,
  find,
  some,
  every,
  count,
  sumBy,
  minBy,
  maxBy,
  groupBy,
  reduce,
  forEach,
  consume,
};

/** The pipeline itself, as `run` makes it. */
type IPipeline = {
  next(): Promise<IteratorResult<unknown, undefined>>;
  return(): Promise<IteratorResult<unknown, undefined>>;
};
type IReadable = IPipeline & AsyncIterable<unknown>;
type IResolver = (
  items: AsyncIterable<unknown>,
  ...args: any[]
) => Promise<unknown>;

/**
 * A resolver as a method of the pipeline. `for await` closes a pipeline the
 * resolver leaves early; one that refuses its arguments never got that far.
 */
const methodOf = (resolver: IResolver) =>
  async function (this: IReadable, ...args: unknown[]) {
    try {
      return await resolver(this, ...args);
    } catch (error) {
      await this.return().catch(ignoreError);
      throw error;
    }
  };

const prototype: object = {
  [Symbol.asyncIterator]() {
    return this;
  },
  async [Symbol.asyncDispose](this: IPipeline) {
    await this.return();
  },
  ...Object.fromEntries(
    Object.entries(resolvers).map(([name, resolver]) => [
      name,
      methodOf(resolver as IResolver),
    ]),
  ),
};

// The pipeline's own `next` and `return` are the result's: nothing wraps it.
export const createResult = (pipeline: IPipeline): unknown =>
  Object.assign(Object.create(prototype), pipeline);
