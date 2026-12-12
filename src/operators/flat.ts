import { READ, give, type IYieldedOperator } from "../runner/protocol.ts";

/** `depth` as `Array.prototype.flat` reads it: 1 by default, `NaN` as 0. */
function toFlatDepth(depth: number | undefined): number {
  if (depth === undefined) return 1;
  const number = +depth;
  return Number.isNaN(number) ? 0 : Math.trunc(number);
}

/**
 * Flattens the items that are arrays, `depth` levels deep, as
 * `Array.prototype.flat` does. Other iterables are given as they are.
 */
export function* flat<T, const Depth extends number = 1>(
  depth?: Depth,
): IYieldedOperator<T, FlatArray<T[], Depth>> {
  const flatDepth = toFlatDepth(depth);
  let next = yield READ;
  while (true) {
    const items: FlatArray<T[], Depth>[] =
      Array.isArray(next) && flatDepth > 0
        ? next.flat(flatDepth - 1)
        : [next as FlatArray<T[], Depth>];
    for (const value of items) yield give(value);
    next = yield READ;
  }
}
