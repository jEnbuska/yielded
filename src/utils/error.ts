// What the library's errors are made with, and what drops one.

/**
 * Describes an argument for an error message without converting it, and adds
 * the number it converted to, when given, since that isn't obvious from the
 * value.
 */
export function describe(value: unknown, converted?: number): string {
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

/**
 * Does nothing with the error it's given, for a promise whose rejection has
 * no caller left to reach, or that's only ever raced: `promise.catch(
 * ignoreError)` keeps it from being reported as unhandled.
 */
export function ignoreError(_error: unknown): void {}
