import type { ICreateOperator } from "../protocol.ts";

/** `depth` as `Array.prototype.flat` reads it: 1 by default, `NaN` as 0. */
function toFlatDepth(depth: number | undefined): number {
  if (depth === undefined) return 1;
  const number = +depth;
  return Number.isNaN(number) ? 0 : Math.trunc(number);
}

/**
 * Gives the items of each item that is an array, `depth` levels deep, as
 * `Array.prototype.flat` does. An item that is no array, another iterable
 * included, is given as it is. A `Promise` in such an array is awaited.
 *
 * @param depth How many levels of arrays to flatten: 1 by default.
 * @returns An operator for `Yielded(source, …operators)`.
 * @example
 * ```ts
 * await Yielded([[1, 2], [3, [4]]], Yielded.flat()).toArray();
 * // => [1, 2, 3, [4]]
 *
 * await Yielded([[1, [2, [3]]]], Yielded.flat(2)).toArray();
 * // => [1, 2, [3]]
 * ```
 */
export function flat<T, const Depth extends number = 1>(
  depth?: Depth,
): ICreateOperator<T, Awaited<FlatArray<T[], Depth>>> {
  const flatDepth = toFlatDepth(depth);
  return function initFlat() {
    return {
      run: async function* runFlat() {
        while (true) {
          const next = yield { type: "READ" };
          const items: FlatArray<T[], Depth>[] =
            Array.isArray(next) && flatDepth > 0
              ? next.flat(flatDepth - 1)
              : [next as FlatArray<T[], Depth>];
          for (const data of items) yield { type: "WRITE", data: await data };
        }
      },
    };
  };
}
