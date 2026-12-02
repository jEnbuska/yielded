const MAX_PARALLEL = 50;

/**
 * Validates and normalises the `count` argument of `take`, `drop`,
 * `takeLast` and `dropLast` the way the native `Iterator.prototype.take`
 * and `drop` do, so every flow accepts the same values and gives the same
 * count as the native helpers:
 *
 * 1. The value is converted with ToNumber, once (`"2"` is `2`, `null` is `0`,
 *    `true` is `1`, an object goes through its `valueOf`). A symbol or a
 *    bigint can't be converted and throws a `TypeError`.
 * 2. `NaN` throws a `RangeError`.
 * 3. The number is truncated towards zero with ToIntegerOrInfinity (`1.5` is
 *    `1`, `-0.5` is `0`), and `Infinity` stays.
 * 4. A count below `0`, or a finite count above `Number.MAX_SAFE_INTEGER`,
 *    throws a `RangeError`. Current Chrome, Firefox and Safari reject counts
 *    above `Number.MAX_SAFE_INTEGER`, while Node.js 22 and 24 accept them, so
 *    every flow rejects them, the narrowest of the engines' rules.
 *
 * The error messages are the library's own, the same in every engine, and
 * name the method and the value.
 */
export function toCount(method: string, count: number): number {
  const value: unknown = count;
  if (typeof value === "symbol" || typeof value === "bigint") {
    throw new TypeError(
      `${method}(count): count must be a number, but got ${describe(value)}`,
    );
  }
  const number = +(value as number);
  const integer = Math.trunc(number) || 0;
  if (
    Number.isNaN(number) ||
    integer < 0 ||
    (integer > Number.MAX_SAFE_INTEGER && integer !== Infinity)
  ) {
    throw new RangeError(
      `${method}(count): count must be from 0 to Number.MAX_SAFE_INTEGER, or Infinity, but got ${describe(value, number)}`,
    );
  }
  return integer;
}

/**
 * Validates and normalises the `count` argument of `parallel(count)`: it's
 * converted and truncated like {@link toCount}'s, and must then be from 1 to
 * 50.
 */
export function toParallelCount(count: number): number {
  const value: unknown = count;
  if (typeof value === "symbol" || typeof value === "bigint") {
    throw new TypeError(
      `parallel(count): count must be a number, but got ${describe(value)}`,
    );
  }
  const number = +(value as number);
  const integer = Math.trunc(number);
  if (!(integer >= 1 && integer <= MAX_PARALLEL)) {
    throw new RangeError(
      `parallel(count): count must be from 1 to ${MAX_PARALLEL}, but got ${describe(value, number)}`,
    );
  }
  return integer;
}

/**
 * Describes a count for an error message without converting it again, and
 * adds the number it converted to when that isn't obvious from the value.
 */
function describe(value: unknown, converted?: number): string {
  let shown: string;
  switch (typeof value) {
    case "number":
      return Object.is(value, -0) ? "-0" : String(value);
    case "string":
      shown = JSON.stringify(value);
      break;
    case "bigint":
      return `${value}n`;
    case "symbol":
      return value.toString();
    case "function":
      shown = "a function";
      break;
    case "object":
      shown = value === null ? "null" : Object.prototype.toString.call(value);
      break;
    default:
      shown = String(value);
  }
  return converted === undefined
    ? shown
    : `${shown} (converts to ${String(converted)})`;
}
