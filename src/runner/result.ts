// What `Yielded(…)` returns: the pipeline, which is an iterator, with the
// resolvers as its methods.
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
import type { IYieldedResolver } from "./protocol.ts";
import { resolveAsync, resolveSync } from "./resolve.ts";
import type { asyncPipeline, syncPipeline } from "./pipeline.ts";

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

type ICreateResolver = (...args: any[]) => IYieldedResolver<any, unknown>;

/** Each resolver as a method that runs it over the pipeline it is called on. */
function methodsOf<TPipeline>(
  resolve: (
    pipeline: TPipeline,
    resolver: IYieldedResolver<any, unknown>,
  ) => unknown,
) {
  return Object.fromEntries(
    Object.entries(resolvers).map(
      ([name, create]: [string, ICreateResolver]) => [
        name,
        function (this: TPipeline, ...args: unknown[]) {
          return resolve(this, create(...args));
        },
      ],
    ),
  );
}

// Extends the language's Iterator, so a sync pipeline is an iterator like any
// other: `Iterator.from` gives it back as it is, and `for…of` reads it.
const syncPrototype: object = Object.assign(Object.create(Iterator.prototype), {
  [Symbol.dispose](this: ISyncPipeline) {
    this.return();
  },
  ...methodsOf(resolveSync),
});

const asyncPrototype: object = {
  [Symbol.asyncIterator]() {
    return this;
  },
  async [Symbol.asyncDispose](this: IAsyncPipeline) {
    await this.return();
  },
  ...methodsOf(resolveAsync),
};

type ISyncPipeline = ReturnType<typeof syncPipeline>;
type IAsyncPipeline = ReturnType<typeof asyncPipeline>;

// The pipeline's own `next` and `return` are the result's: nothing wraps it.
export const createSyncResult = (pipeline: ISyncPipeline): unknown =>
  Object.assign(Object.create(syncPrototype), pipeline);

export const createAsyncResult = (pipeline: IAsyncPipeline): unknown =>
  Object.assign(Object.create(asyncPrototype), pipeline);
