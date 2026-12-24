import { assertIsCallback } from "./utils.ts";
import { describe } from "../utils/error.ts";
import type { ICreateOperator } from "../protocol.ts";
import {
  closeIterator,
  isIterableOrIterator,
  openIterator,
  type AnyIterator,
} from "../utils/iterable.ts";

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
  if (typeof value === "string" || !isIterableOrIterator(value)) {
    throw new TypeError(
      `flatMap(mapper): mapper must return an iterable or an iterator, sync or async, but got ${describe(value)}`,
    );
  }
  const iterator: AnyIterator<T> = openIterator(value);
  return {
    [Symbol.asyncIterator]: () => ({
      next: async () => iterator.next(),
      return: async () => {
        await closeIterator(iterator); // as a source is closed: what its return() answers must be an object
        return { done: true, value: undefined };
      },
    }),
  };
}

/**
 * Gives each item of what `mapper` returns for an item, one after another.
 *
 * The mapper may return an array, any other iterable, an iterator or a
 * generator, and the async ones of each, or a `Promise` of one. Every
 * `Promise` on the way is awaited: one the mapper returns, and one that is an
 * item. A string or a plain value rejects the pipeline with a `TypeError`.
 *
 * It reads what the mapper returned one item at a time, so an operator after
 * it that stops early, such as `take`, leaves the rest unread and closes it.
 *
 * @param mapper Called with each item and its index, which counts from 0.
 * @returns An operator for `Yielded(source, …operators)`.
 * @throws {TypeError} When `mapper` isn't a function.
 * @example
 * ```ts
 * await Yielded([1, 2], Yielded.flatMap((n) => [n, n * 10])).toArray();
 * // => [1, 10, 2, 20]
 *
 * // An async generator for each item:
 * async function* pagesOf(user) {
 *   for (let page = 1; page <= user.pages; page++) yield loadPage(user, page);
 * }
 * await Yielded(users, Yielded.flatMap(pagesOf)).toArray();
 * ```
 */
export function flatMap<TIn, TOut>(
  mapper: (
    next: TIn,
    index: number,
  ) => IFlatMapResult<TOut> | PromiseLike<IFlatMapResult<TOut>>,
): ICreateOperator<TIn, Awaited<TOut>> {
  assertIsCallback("flatMap", "mapper", mapper);
  return function initFlatMap() {
    let index = 0;
    return {
      run: async function* runFlatMap() {
        while (true) {
          const next = yield { type: "READ" };
          const answer = await mapper(next, index++);
          for await (const data of toAsyncIterable(answer)) {
            yield { type: "WRITE", data: await data }; // an item can be a Promise: an async iterator made by hand can give one too
          }
        }
      },
    };
  };
}
