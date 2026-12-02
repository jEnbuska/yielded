const MAX_PARALLEL = 50;

/**
 * Validates and normalises a `count` argument exactly as the native
 * `Iterator.prototype.take` (`"take"`) or `drop` (`"drop"`) does, so every
 * flow accepts the same values and throws the same errors as the native
 * helper: the engine's own `RangeError` for `NaN` or a negative count, and
 * its `TypeError` for a value that can't be converted to a number.
 *
 * Returns the count after ToIntegerOrInfinity: `1.5` becomes `1`, `-0.5`
 * becomes `0` and `Infinity` stays.
 */
export function toCount(like: "take" | "drop", count: number): number {
  // The native helper checks its argument as soon as it's called, so calling
  // it on an empty iterator throws the engine's own error for a bad count.
  [].values()[like](count);
  return Math.trunc(+count) || 0;
}

/**
 * Validates and normalises the `count` argument of `parallel(count)`: a
 * fraction is truncated, and the result must be from 1 to 50.
 */
export function toParallelCount(count: number): number {
  const integer = Math.trunc(+count);
  if (!(integer >= 1 && integer <= MAX_PARALLEL)) {
    throw new RangeError(
      `parallel(count): count must be from 1 to ${MAX_PARALLEL}, but got ${String(count)}`,
    );
  }
  return integer;
}
