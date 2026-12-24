// The checks of what an operator or a resolver is called with.
import { describe } from "../utils/error.ts";

/** Throws a `TypeError` that names the method when its callback isn't a function. */
export function assertIsCallback(
  method: string,
  name: string,
  callback: unknown,
): asserts callback is (...args: any[]) => unknown {
  if (typeof callback === "function") return;
  throw new TypeError(
    `${method}(${name}): ${name} must be a function, but got ${describe(callback)}`,
  );
}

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
export function asCount(method: string, count: number): number {
  const value: unknown = count;
  if (typeof value === "symbol" || typeof value === "bigint") {
    throw new TypeError(
      `${method}(count): count must be a number, but got ${describe(value)}`,
    );
  }
  const number = +(value as number); // ToNumber, once
  const integer = Math.trunc(number); // ToIntegerOrInfinity: NaN and -Infinity stay, and fail below
  const isValid =
    integer === Infinity || (Number.isSafeInteger(integer) && integer >= 0);
  if (!isValid) {
    throw new RangeError(
      `${method}(count): count must be from 0 to Number.MAX_SAFE_INTEGER, or Infinity, but got ${describe(value, number)}`,
    );
  }
  return integer + 0; // -0, from -0 or -0.5, is 0
}
