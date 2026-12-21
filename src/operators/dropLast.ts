import { toCount } from "../utils/count.ts";
import type { ICreateOperator } from "../runner/protocol.ts";

/**
 * Gives every item but the last `count`. It holds `count` items back, so each
 * item is given `count` reads late.
 */
export function dropLast<T>(count: number): ICreateOperator<T> {
  const size = toCount("dropLast", count);
  return {
    // It holds the last items, which one copy does alone.
    concurrent: 1,
    init: function initDropLast() {
      const held: T[] = [];
      return async function* runDropLast() {
        while (true) {
          held.push(yield { type: "READ" });
          if (held.length > size) yield { type: "WRITE", data: held.shift()! };
        }
      };
    },
  };
}
