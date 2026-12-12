import type { IYieldedOperator } from "../runner/protocol.ts";

const READ_AWAITED = { more: true, awaited: true } as const;

/**
 * `Yielded.await()`: the one operator the runner awaits. It gives each item
 * on as it is, marked `awaited`, and the runner awaits it before the next
 * operator gets it, so `Promise<T>` in is `T` out. From here on the pipeline
 * is async. One item is awaited at a time, in order, unless it's inside
 * `Yielded.parallel(count, …)`.
 */
export function* awaited<T>(): IYieldedOperator<T, Awaited<T>, true> {
  let next = yield READ_AWAITED;
  while (true) {
    // The runner awaits this output, which is what makes it `Awaited<T>`.
    const value = next as Awaited<T>;
    next = yield { more: true, awaited: true, output: { value } };
  }
}
