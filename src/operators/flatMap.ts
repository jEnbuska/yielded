import { assertIsCallback } from "../utils/callback.ts";
import { describe } from "../utils/describe.ts";
import type { ICreateOperator } from "../runner/protocol.ts";
import { isIterable, isIterator } from "../runner/source.ts";

/** What a `flatMap` mapper returns: an iterable or an iterator, not a string. */
export type IFlatMapResult<T> = (Iterable<T> | Iterator<T>) & {
  readonly charAt?: never;
};

function toIterable<T>(value: IFlatMapResult<T>): Iterable<T> {
  if (typeof value !== "string") {
    if (isIterable(value)) return value as Iterable<T>;
    if (isIterator(value)) return Iterator.from(value);
  }
  throw new TypeError(
    `flatMap(mapper): mapper must return an iterable or an iterator, but got ${describe(value)}`,
  );
}

/**
 * Gives each item of what `mapper` returns, one at a time, so a step after it
 * that stops early leaves the rest unread, and closes what was being read. A
 * `Promise` is awaited, whether `mapper` returns one or it is one of the items.
 */
export function flatMap<TIn, TOut>(
  mapper: (
    next: TIn,
    index: number,
  ) =>
    | IFlatMapResult<TOut | PromiseLike<TOut>>
    | PromiseLike<IFlatMapResult<TOut | PromiseLike<TOut>>>,
): ICreateOperator<TIn, TOut> {
  assertIsCallback("flatMap", "mapper", mapper);
  return function createFlatMap() {
    let index = 0;
    return function* runFlatMap() {
      while (true) {
        const next = yield { type: "READ" };
        // What a RESOLVE gives back isn't an item, which is all the
        // generator's type knows of.
        const answer: unknown = yield {
          type: "RESOLVE",
          data: mapper(next, index++),
        };
        const inner = answer as IFlatMapResult<TOut | PromiseLike<TOut>>;
        for (const data of toIterable(inner)) yield { type: "WRITE", data };
      }
    };
  };
}
