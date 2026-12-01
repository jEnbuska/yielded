const MAX_PARALLEL = 50;

/**
 * Validates and normalises the `count` argument of `take`, `drop`,
 * `takeLast` and `dropLast` the way the native `Iterator.prototype.take`
 * and `drop` do: the count is converted to a number and through
 * ToIntegerOrInfinity (`1.5` becomes `1`, `Infinity` stays), and `NaN` or a
 * negative count throws a `RangeError` naming the method and the value.
 */
export function toCount(method: string, count: number): number {
  const number = +count;
  if (Number.isNaN(number)) {
    throw new RangeError(
      `${method}(count): count must be a number, but got ${String(count)}`,
    );
  }
  // ToIntegerOrInfinity: truncate towards zero, so -0.5 becomes 0.
  const integer = Math.trunc(number) || 0;
  if (integer < 0) {
    throw new RangeError(
      `${method}(count): count must be 0 or more, but got ${String(count)}`,
    );
  }
  return integer;
}

/**
 * Validates and normalises the `count` argument of `parallel(count)` by the
 * same rule as {@link toCount}, and requires the result to be from 1 to 50.
 */
export function toParallelCount(count: number): number {
  const integer = toCount("parallel", count);
  if (integer < 1 || integer > MAX_PARALLEL) {
    throw new RangeError(
      `parallel(count): count must be from 1 to ${MAX_PARALLEL}, but got ${String(count)}`,
    );
  }
  return integer;
}
