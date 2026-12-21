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

type Success<T> = readonly [data: T, error: undefined];
type Failure<E> = readonly [data: undefined, error: E];
type Result<T, E extends Error = Error> = Success<T> | Failure<E>;

const toError = (e: unknown): Error =>
  e instanceof Error ? e : new Error(String(e), { cause: e });

export function tryCatch(fn: () => never): Failure<Error>;
export function tryCatch<T>(fn: () => Promise<T>): Promise<Result<T>>;
export function tryCatch<T>(fn: () => T): Result<T>;
export function tryCatch<T>(
  fn: () => T | Promise<T>,
): Result<T> | Promise<Result<T>> {
  try {
    const value = fn();
    if (value instanceof Promise) {
      return value.then(
        (data): Success<T> => [data, undefined],
        (e): Failure<Error> => [undefined, toError(e)],
      );
    }
    return [value, undefined];
  } catch (e) {
    return [undefined, toError(e)];
  }
}
