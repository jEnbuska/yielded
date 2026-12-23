// `createPipeline` checks the arguments of `Yielded(…)` and starts the
// pipeline: runners over the operators' jobs (runners/). What it returns is
// an async iterator with the resolvers as its methods (`toPipeline`).
import { splitYieldedArgs } from "./options.ts";
import type { ICreateOperator } from "../protocol.ts";
import { asOpenSource, assertIsSource } from "./source.ts";
import { createPipelineGenerator } from "./createPipelineGenerator.ts";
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
import type {
  IYieldedOptions,
  IYieldedPipeline,
  IYieldedSource,
} from "../types.ts";
import { ignoreError } from "../utils/error.ts";

/**
 * The pipeline of `Yielded(source, …operators, options?)`. Its arguments
 * are checked when it is called, and nothing runs before the first `next()`.
 *
 * `createPipelineGenerator`, an async generator, is the pipeline, in every
 * order. Its first read calls every operator, starts their
 * generators and reads the source's first item (`createJobLanes`).
 */
export function createPipeline(
  source: IYieldedSource,
  ...rest: (ICreateOperator<any> | IYieldedOptions)[]
): IYieldedPipeline<unknown> {
  assertIsSource(source);
  const { operators, concurrent, order, signal } = splitYieldedArgs(rest);

  // Runners over one matrix of jobs (createPipelineGenerator.ts).
  const opened = asOpenSource(source);
  const generator = createPipelineGenerator(opened, {
    operators,
    concurrent,
    order,
    signal,
  });
  let isUnread = true;
  const close = async () => {
    const closeHere = isUnread; // a generator that was never read has no `finally` block to run
    isUnread = false;
    const done = await generator.return(undefined);
    if (closeHere) await opened.return?.();
    return done;
  };
  return toPipeline({
    next: async () => {
      if (signal.aborted) void close().catch(ignoreError); // a reader doesn't return() what rejected its read, as `for await` doesn't
      signal.throwIfAborted();
      isUnread = false;
      return generator.next();
    },
    return: close,
  });
}

const resolvers = Object.entries({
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
}) as [string, IResolver][];

type IResolver = (
  items: AsyncIterable<unknown>,
  ...args: any[]
) => Promise<unknown>;

/**
 * The pipeline of an iterator: itself as an async iterable, with the
 * resolvers as its methods. They close over it, so none of them needs `this`.
 */
function toPipeline(
  iterator: Pick<AsyncIterator<unknown, undefined>, "next"> & {
    return: () => Promise<IteratorResult<unknown, undefined>>;
  },
): IYieldedPipeline<unknown> {
  const pipeline = {
    ...iterator,
    [Symbol.asyncIterator]: () => pipeline,
    [Symbol.asyncDispose]: async () => void (await iterator.return()),
    ...Object.fromEntries(
      resolvers.map(([name, resolver]) => [
        name,
        async (...args: unknown[]) => {
          try {
            return await resolver(pipeline, ...args);
          } catch (error) {
            await iterator.return().catch(ignoreError); // `for await` closes a pipeline the resolver leaves early; one that refuses its arguments never got that far
            throw error;
          }
        },
      ]),
    ),
  };
  return pipeline as unknown as IYieldedPipeline<unknown>;
}
