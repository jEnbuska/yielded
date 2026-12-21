import { assertIsCallback } from "../utils/callback.ts";
import { describe } from "../utils/error.ts";
import { doneResult } from "../utils/iteratorResult.ts";
import type { ICreateOperator } from "../runner/protocol.ts";
import {
  asOpenSource,
  isAsyncIterable,
  isIterable,
  isIterator,
} from "../runner/source.ts";

/**
 * What a `flatMap` mapper returns: an iterable or an iterator, sync or async,
 * not a string.
 */
export type IFlatMapResult<T> = (
  | Iterable<T>
  | Iterator<T>
  | AsyncIterable<T>
  | AsyncIterator<T>
) & {
  readonly charAt?: never;
};

/**
 * What `mapper` returned as something `for await` reads, and closes when it
 * stops early. It is opened as a source is: its sync iterator if it has one,
 * else its async one, and an iterator as it is. `next` is async, so a sync
 * iterator and an async one are read alike.
 */
function toAsyncIterable<T>(value: IFlatMapResult<T>): AsyncIterable<T> {
  const isReadable =
    typeof value !== "string" &&
    (isIterable(value) || isAsyncIterable(value) || isIterator(value));
  if (!isReadable) {
    throw new TypeError(
      `flatMap(mapper): mapper must return an iterable or an iterator, sync or async, but got ${describe(value)}`,
    );
  }
  const iterator = asOpenSource(value) as Iterator<T> | AsyncIterator<T>;
  return {
    [Symbol.asyncIterator]: () => ({
      next: async () => iterator.next(),
      return: async () => (await iterator.return?.()) ?? doneResult(),
    }),
  };
}

/**
 * Gives each item of what `mapper` returns, one at a time, so a step after it
 * that stops early leaves the rest unread, and closes what was being read.
 * `mapper` may return an array, any other iterable, an iterator or a
 * generator, and the async ones of each. Every `Promise` on the way is
 * awaited: one `mapper` returns, one an async iterator gives, and one that is
 * an item.
 */
export function flatMap<TIn, TOut>(
  mapper: (
    next: TIn,
    index: number,
  ) => IFlatMapResult<TOut> | PromiseLike<IFlatMapResult<TOut>>,
): ICreateOperator<TIn, Awaited<TOut>> {
  assertIsCallback("flatMap", "mapper", mapper);
  return {
    init: function initFlatMap() {
      let index = 0;
      return async function* runFlatMap() {
        while (true) {
          const next = yield { type: "READ" };
          const answer = await mapper(next, index++);
          for await (const data of toAsyncIterable(answer)) {
            // An item that is a Promise, which an async iterator made by
            // hand can give too.
            yield { type: "WRITE", data: await data };
          }
        }
      };
    },
  };
}
