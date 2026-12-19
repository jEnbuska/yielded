import { describe } from "./describe.ts";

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
