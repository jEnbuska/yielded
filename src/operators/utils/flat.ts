// Array.prototype.flat's coercion of depth: undefined is 1, anything else
// goes through ToIntegerOrInfinity (NaN is 0, fractions are truncated).
export function toFlatDepth<const Depth extends number>(depth?: Depth): Depth {
  if (depth === undefined) return 1 as Depth;
  const number = +depth;
  return (Number.isNaN(number) ? 0 : Math.trunc(number)) as Depth;
}
