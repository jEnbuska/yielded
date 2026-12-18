import type { ICreateOperator } from "../runner/protocol.ts";
import { assertIsNotComposedForOne } from "../utils/order.ts";

/** `depth` as `Array.prototype.flat` reads it: 1 by default, `NaN` as 0. */
function toFlatDepth(depth: number | undefined): number {
  if (depth === undefined) return 1;
  const number = +depth;
  return Number.isNaN(number) ? 0 : Math.trunc(number);
}

/**
 * Flattens the items that are arrays, `depth` levels deep, as
 * `Array.prototype.flat` does. Other iterables are given as they are. An
 * item of such an array that is a `Promise` is awaited.
 */
export function flat<T, const Depth extends number = 1>(
  depth?: Depth,
): ICreateOperator<T, Awaited<FlatArray<T[], Depth>>> {
  const flatDepth = toFlatDepth(depth);
  return function createFlat({ isComposedForOne }) {
    assertIsNotComposedForOne("flat", isComposedForOne);
    return function* runFlat() {
      while (true) {
        const next = yield { type: "READ" };
        const items: FlatArray<T[], Depth>[] =
          Array.isArray(next) && flatDepth > 0
            ? next.flat(flatDepth - 1)
            : [next as FlatArray<T[], Depth>];
        for (const data of items) {
          // What the runner makes of a Promise, which the types can't follow.
          yield { type: "WRITE", data: data as Awaited<typeof data> };
        }
      }
    };
  };
}
