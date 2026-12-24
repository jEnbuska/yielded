import { asCount } from "./utils.ts";
import type { ICreateOperator } from "../protocol.ts";

/**
 * Gives every item but the last `count`. It holds `count` items back, so each
 * item is given `count` reads late.
 */
export function dropLast<T>(count: number): ICreateOperator<T> {
  const size = asCount("dropLast", count);
  return function w() {
    return {
      maxConcurrent: 1, // it holds the last items, which one copy does alone
      run: async function* runDropLast() {
        const held: T[] = [];
        while (true) {
          held.push(yield { type: "READ" });
          if (held.length > size) yield { type: "WRITE", data: held.shift()! };
        }
      },
    };
  };
}
