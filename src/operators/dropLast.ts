import { toCount } from "../utils/count.ts";
import { type IYieldedOperator } from "../runner/protocol.ts";

/**
 * Gives every item but the last `count`. It holds `count` items back, so each
 * item is given `count` reads late.
 */
export function* dropLast<T>(count: number): IYieldedOperator<T> {
  const size = toCount("dropLast", count);
  const held: T[] = [];

  while (true) {
    const next = yield { type: "READ" };
    held.push(next);
    if (held.length > size) {
      yield { type: "WRITE", data: held.shift()! };
    }
  }
}
