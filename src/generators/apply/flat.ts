import type {
  IMaybeAwaited,
  INextYielded,
  IYieldedFlow,
} from "../../general/types.ts";
import type { IYieldedAsyncGenerator } from "../async/types.ts";
import type { IParallelGeneratorSubConfig } from "../parallel/types.ts";
import type { IYieldedSyncGenerator } from "../sync/types.ts";

export interface IYieldedFlat<T, TFlow extends IYieldedFlow> {
  /**
   * See {@link https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/flat}
   *
   * Returns a new sequence where all sub-array elements are recursively
   * concatenated into it up to the specified depth.
   *
   * By default, `depth` is `1`, meaning only the first level of nested arrays
   * will be flattened. Supports deeper levels by specifying a `depth`.
   *
   * `depth` is coerced like `Array.prototype.flat` does it: `undefined` means
   * `1`, and any other value is truncated to an integer, so `NaN`, `null` and
   * a fraction below `1` mean `0` (nothing is flattened), and a negative depth
   * flattens nothing either.
   *
   * @example
   * ```ts
   * Yielded.from([[1], [2], [3]])
   *   .flat()
   *   .toArray() satisfies number[] // [1, 2, 3]
   * ```
   * ```ts
   * Yielded.from([[1], [[2]], [[[3]]]])
   *   .flat(2)
   *   .toArray() satisfies Array<number | number[]> // [1, 2, [3]]
   * ```
   * ```ts
   * Yielded.from([1, [2, [3, 4]], 5])
   *   .flat()
   *   .toArray() satisfies Array<number | number[]> // [1, 2, [3, 4], 5]
   * ```
   */
  flat<Depth extends number = 1>(
    depth?: Depth,
  ): INextYielded<IMaybeAwaited<FlatArray<T[], Depth>, TFlow>, TFlow>;
}

// Array.prototype.flat's coercion of depth: undefined is 1, anything else
// goes through ToIntegerOrInfinity (NaN is 0, fractions are truncated).
function toFlatDepth<const Depth extends number>(depth?: Depth): Depth {
  if (depth === undefined) return 1 as Depth;
  const number = +depth;
  return (Number.isNaN(number) ? 0 : Math.trunc(number)) as Depth;
}

function nextToFlat<T, const Depth extends number = 1>(
  next: T,
  depth: Depth,
): Array<FlatArray<Awaited<T>[], Depth>> {
  if (!Array.isArray(next) || depth <= 0) return [next] as any;
  return next.flat(depth - 1) as any;
}

export function* flatSync<T, const Depth extends number = 1>(
  generator: IYieldedSyncGenerator<T>,
  depth?: Depth,
): IYieldedSyncGenerator<FlatArray<T[], Depth>> {
  depth = toFlatDepth(depth);
  for (const next of generator) yield* nextToFlat(next, depth);
}

export async function* flatAsync<T, const Depth extends number = 1>(
  generator: IYieldedAsyncGenerator<T>,
  depth?: Depth,
): IYieldedAsyncGenerator<Awaited<FlatArray<T[], Depth>>> {
  depth = toFlatDepth(depth);
  for await (const next of generator) yield* nextToFlat(next, depth);
}

export function flatParallel<T, const Depth extends number = 1>(
  depth?: Depth,
): IParallelGeneratorSubConfig<T, Awaited<FlatArray<T[], Depth>>> {
  depth = toFlatDepth(depth);
  return {
    name: "flat",
    async *onNext(next) {
      yield* nextToFlat<T, Depth>(next, depth);
    },
  };
}
