import { batch } from "./operators/batch.ts";
import { compose } from "./operators/compose.ts";
import { drop } from "./operators/drop.ts";
import { dropLast } from "./operators/dropLast.ts";
import { filter } from "./operators/filter.ts";
import { flat } from "./operators/flat.ts";
import { flatMap } from "./operators/flatMap.ts";
import { map } from "./operators/map.ts";
import { mapPairwise } from "./operators/mapPairwise.ts";
import { resolve } from "./operators/resolve.ts";
import { take } from "./operators/take.ts";
import { takeWhile } from "./operators/takeWhile.ts";
import { tap } from "./operators/tap.ts";
import type { IYieldedCompose, IYieldedSignatures } from "./overloads.ts";
import { runPipeline } from "./runner/pipeline.ts";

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
   * The same operator, with its callback's `Promise`s awaited, one at a time
   * and in order, unless it's in a `Yielded.compose(…, { concurrent })`.
   */
  resolve,
  /**
   * One operator made of several, to give them a name or to use them again.
   * With `{ concurrent: count }` it works on up to `count` items at once, and
   * gives each on as it's ready, so not in the source's order.
   */
  compose: compose as IYieldedCompose,
};

/**
 * `Yielded(source, …operators, options?)` runs `source` through the operators
 * and returns the pipeline, whose resolvers (`toArray()`, `reduce()`,
 * `find()`, …) read it and give a `Promise` of the result. The source can be
 * sync or async. It is lazy: nothing is read before a resolver, or the
 * pipeline's own `next()`, asks for it.
 *
 * A callback's `Promise` is an item like any other, until
 * `Yielded.resolve(operator)` awaits it.
 *
 * @example
 * ```ts
 * await Yielded(
 *   [1, 2, 3, 4],
 *   Yielded.filter((n) => n % 2 === 0),
 *   Yielded.map((n) => n * 10),
 * ).toArray();
 * // => [20, 40]
 *
 * await Yielded(
 *   ["a", "b"],
 *   Yielded.resolve(Yielded.map((id) => load(id))),
 * ).toArray();
 * ```
 */
/** The `Yielded` function, with the operators as its properties. */
export type IYielded = IYieldedSignatures & typeof yieldedOperators;

export const Yielded: IYielded = Object.assign(
  runPipeline as IYieldedSignatures,
  yieldedOperators,
);
