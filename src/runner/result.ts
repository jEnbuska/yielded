// What `Yielded(…)` returns: the pipeline's last stage as an iterator, with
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
import type { IYieldedResolver } from "./protocol.ts";
import { resolveAsync, resolveSync } from "./resolve.ts";
import { over } from "./step.ts";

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

const STREAM = Symbol("Yielded.stream");
type IHolder<TStream> = { [STREAM]: TStream };
type ICreateResolver = (...args: any[]) => IYieldedResolver<any, unknown>;

/** Each resolver as a method that runs it over the holder's stream. */
function methodsOf<TStream>(
  resolve: (
    stream: TStream,
    resolver: IYieldedResolver<any, unknown>,
  ) => unknown,
) {
  return Object.fromEntries(
    Object.entries(resolvers).map(
      ([name, create]: [string, ICreateResolver]) => [
        name,
        function (this: IHolder<TStream>, ...args: unknown[]) {
          return resolve(this[STREAM], create(...args));
        },
      ],
    ),
  );
}

// Extends the language's Iterator, so a sync pipeline is an iterator like any
// other: `Iterator.from` gives it back as it is, and `for…of` reads it.
const syncPrototype: object = Object.assign(Object.create(Iterator.prototype), {
  next(this: IHolder<Iterator<unknown>>) {
    return this[STREAM].next();
  },
  return(this: IHolder<Iterator<unknown>>) {
    return this[STREAM].return?.() ?? over;
  },
  [Symbol.dispose](this: IHolder<Iterator<unknown>>) {
    this[STREAM].return?.();
  },
  ...methodsOf(resolveSync),
});

const asyncPrototype: object = {
  next(this: IHolder<AsyncIterator<unknown>>) {
    return this[STREAM].next();
  },
  async return(this: IHolder<AsyncIterator<unknown>>) {
    return (await this[STREAM].return?.()) ?? over;
  },
  [Symbol.asyncIterator]() {
    return this;
  },
  async [Symbol.asyncDispose](this: IHolder<AsyncIterator<unknown>>) {
    await this[STREAM].return?.();
  },
  ...methodsOf(resolveAsync),
};

function createResult<TStream>(prototype: object, stream: TStream): unknown {
  const result: IHolder<TStream> = Object.create(prototype);
  result[STREAM] = stream;
  return result;
}

export const createSyncResult = (stream: Iterator<unknown>) =>
  createResult(syncPrototype, stream);

export const createAsyncResult = (stream: AsyncIterator<unknown>) =>
  createResult(asyncPrototype, stream);
