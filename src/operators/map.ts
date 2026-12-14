import { assertIsCallback } from "../utils/callback.ts";
import {
  READ,
  giveAndRead,
  type IYieldedOperator,
} from "../runner/protocol.ts";

/**
 * Gives what `mapper` returns for each item, as it is: a `Promise` it returns
 * is the next item, until `Yielded.await()` awaits it.
 */
export function* map<TIn, TOut>(
  mapper: (next: TIn, index: number) => TOut,
): IYieldedOperator<TIn, TOut> {
  assertIsCallback("map", "mapper", mapper);
  let index = 0;
  let next = yield READ;
  while (true) next = yield giveAndRead(mapper(next, index++));
}
