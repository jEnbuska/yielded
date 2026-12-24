import { batch } from "./operators/batch.ts";
import { compose } from "./operators/compose.ts";
import { drop } from "./operators/drop.ts";
import { dropLast } from "./operators/dropLast.ts";
import { filter } from "./operators/filter.ts";
import { flat } from "./operators/flat.ts";
import { flatMap } from "./operators/flatMap.ts";
import { map } from "./operators/map.ts";
import { mapPairwise } from "./operators/mapPairwise.ts";
import { take } from "./operators/take.ts";
import { takeWhile } from "./operators/takeWhile.ts";
import { tap } from "./operators/tap.ts";
import type { IYieldedCompose, IYieldedSignatures } from "./overloads.ts";
import { createPipeline } from "./pipeline/createPipeline.ts";

const yieldedOperators = {
  /** Gives what `mapper(item, index)` returns for each item. */
  map,
  /** Gives the items `predicate(item, index)` returns a truthy value for. */
  filter,
  /** Calls `callback(item, index)` with each item, and gives it unchanged. */
  tap,
  /** Gives the first `count` items, then closes the source. */
  take,
  /** Gives items until `predicate(item, index)` is falsy for one. */
  takeWhile,
  /** Gives every item after the first `count`. */
  drop,
  /** Gives every item but the last `count`. */
  dropLast,
  /** Gives the items of each item that is an array, `depth` levels deep. */
  flat,
  /** Gives each item of the iterable `mapper(item, index)` returns. */
  flatMap,
  /** Gives what `mapper(previous, next)` returns for each pair of items. */
  mapPairwise,
  /**
   * Gives arrays of items: a falsy `predicate(group, next, index)` starts a
   * new one.
   */
  batch,
  /**
   * Makes one operator of several, to give a part of a pipeline a name and
   * to use it again. The pipeline runs it as its operators written out.
   */
  compose: compose as IYieldedCompose,
};

/** The `Yielded` function, with the operators as its properties. */
export type IYielded = IYieldedSignatures & typeof yieldedOperators;

/**
 * `Yielded(source, …operators, options?)` runs `source` through the operators
 * and returns the pipeline, whose resolvers (`toArray()`, `reduce()`,
 * `find()`, …) read it and give a `Promise` of the result.
 *
 * - It is lazy: nothing is read before a resolver, `for await` or the
 *   pipeline's own `next()` asks for it, and only what the result needs is
 *   read. The source is closed when the pipeline ends early or fails.
 * - A `Promise` an operator's callback returns is awaited before the next
 *   operator gets it: one item at a time and in order, unless the options
 *   say `concurrent`.
 * - The operators are functions on `Yielded`: `Yielded.map`, `filter`, `tap`,
 *   `take`, `takeWhile`, `drop`, `dropLast`, `flat`, `flatMap`,
 *   `mapPairwise`, `batch` and `compose`.
 *
 * @param source An iterable, an iterator or an async iterable. A `Promise`
 *   of one is not a source: `await` it first.
 * @param operators Up to 30 operators, each made by a function on `Yielded`.
 *   An item goes through them in the order they are written.
 * @param options Always last: `{ concurrent, signal }`.
 * @returns The pipeline: an async iterator with the resolvers as its methods.
 * @throws {TypeError} When the source can't be iterated, an operator isn't a
 *   function or `signal` isn't an `AbortSignal`.
 * @throws {RangeError} When `concurrent` isn't an integer from 1 to 50, or
 *   its order isn't one of the three.
 * @example
 * ```ts
 * await Yielded(
 *   [1, 2, 3, 4],
 *   Yielded.filter((n) => n % 2 === 0),
 *   Yielded.map((n) => n * 10),
 * ).toArray();
 * // => [20, 40]
 *
 * // Async callbacks, two at a time, stopped by a signal:
 * await Yielded(ids, Yielded.map((id) => loadUser(id)), {
 *   concurrent: 2,
 *   signal: controller.signal,
 * }).toArray();
 *
 * // It is an async iterator too:
 * for await (const user of Yielded(ids, Yielded.map(loadUser))) {
 *   console.log(user);
 * }
 * ```
 */
export const Yielded: IYielded = Object.assign(
  createPipeline as IYieldedSignatures,
  yieldedOperators,
);
