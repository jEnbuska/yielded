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

type Thrown = [data: undefined, thrown: { error: unknown }]; // what was thrown, as it is, in an object, so that a falsy one is an error too
type Tried<T> = [data: T, thrown?: undefined] | Thrown;

/**
 * Calls `fn` and gives what it returns, or what it threw, with no `try` block
 * where it is called. With a `fn` that returns a `Promise` it gives a
 * `Promise` of the same, which never rejects.
 */
export function tryCatch(fn: () => never): Thrown;
export function tryCatch<T>(fn: () => Promise<T>): Promise<Tried<T>>;
export function tryCatch<T>(fn: () => T): Tried<T>;
export function tryCatch<T>(
  fn: () => T | Promise<T>,
): Tried<T> | Promise<Tried<T>> {
  try {
    const data = fn();
    if (!(data instanceof Promise)) return [data];
    return data.then(
      (resolved): Tried<T> => [resolved],
      (error): Tried<T> => [undefined, { error }],
    );
  } catch (error) {
    return [undefined, { error }];
  }
}
