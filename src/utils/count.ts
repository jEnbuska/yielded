import { describe } from "./describe.ts";

const MAX_CONCURRENT = 50;

/**
 * Validates and normalises the `count` argument of `take`, `drop`,
 * `dropLast` and `toLast` the way the native `Iterator.prototype.take`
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
  // A symbol or a bigint can't be converted to a number, and the native
  // helpers throw a TypeError for it.
  if (typeof value === "symbol" || typeof value === "bigint") {
    throw new TypeError(
      `${method}(count): count must be a number, but got ${describe(value)}`,
    );
  }
  // ToNumber, as the native helpers do: "2" is 2, null is 0, true is 1, and
  // an object is converted through its valueOf. Called once, as natively.
  const number = +(value as number);
  // ToIntegerOrInfinity: truncate towards zero, so 1.5 is 1 and -0.5 is -0.
  // NaN stays NaN and -Infinity stays -Infinity; both fail the check below.
  const integer = Math.trunc(number);
  // Infinity means "all items". Any other count must be an integer from 0 to
  // Number.MAX_SAFE_INTEGER: every engine rejects NaN and negative counts,
  // and current Chrome, Firefox and Safari also reject finite counts above
  // Number.MAX_SAFE_INTEGER (Node.js 22 and 24 accept them).
  const isValid =
    integer === Infinity || (Number.isSafeInteger(integer) && integer >= 0);
  if (!isValid) {
    throw new RangeError(
      `${method}(count): count must be from 0 to Number.MAX_SAFE_INTEGER, or Infinity, but got ${describe(value, number)}`,
    );
  }
  // `+ 0` turns -0 (from -0 or -0.5) into 0.
  return integer + 0;
}

/**
 * Validates the `count` argument of `concurrent(count)`: an integer from 1 to
 * 50. Anything else, a fraction or a string included, throws a `RangeError`.
 */
export function toConcurrentCount(count: number): number {
  if (!Number.isInteger(count) || count < 1 || count > MAX_CONCURRENT) {
    throw new RangeError(
      `concurrent(count): count must be an integer from 1 to ${MAX_CONCURRENT}, but got ${describe(count)}`,
    );
  }
  return count;
}
