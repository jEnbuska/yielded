import { toCount } from "../utils/count.ts";
import {
  READ,
  giveAndRead,
  type IYieldedOperator,
} from "../runner/protocol.ts";

/**
 * Gives every item but the last `count`. It holds `count` items back, so each
 * item is given `count` reads late.
 */
export function* dropLast<T>(count: number): IYieldedOperator<T> {
  const size = toCount("dropLast", count);
  const held: T[] = [];
  let next = yield READ;
  while (true) {
    held.push(next);
    next =
      held.length > size ? yield giveAndRead(held.shift() as T) : yield READ;
  }
}
