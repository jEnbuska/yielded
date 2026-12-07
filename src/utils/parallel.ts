import type { IMaybeAsync } from "../flows/types.ts";

/**
 * Wraps `cb` so that at most `limit` calls run at once: calls past the limit
 * wait in a queue and start in order as earlier ones settle. Each call
 * returns a promise of what `cb` returns. It limits calls in flight, not their
 * rate, unlike lodash's `throttle`.
 *
 * It's for reads (`next()`), not the user's callbacks, so it keeps going after
 * a rejection: every queued read still has to settle, and what it reads stops
 * by itself, rethrowing the error or returning done.
 *
 * @example
 * ```ts
 * const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
 * const double = throttle(2, async (ms: number) => {
 *   await sleep(ms);
 *   return ms * 2;
 * });
 * // The first two start at once, the third once one of them settles.
 * await Promise.all([double(100), double(200), double(50)]);
 * // => [200, 400, 100]
 * ```
 */
export function throttle<TArgs extends any[], TReturn>(
  limit: number,
  cb: (...args: TArgs) => IMaybeAsync<TReturn>,
) {
  let active = 0;
  if (limit <= 0) {
    throw new RangeError("Limit must be greater than 0");
  }
  const queue: Array<{
    args: TArgs;
    resolvable: PromiseWithResolvers<TReturn>;
  }> = [];

  async function processQueue() {
    if (active >= limit) return;
    const next = queue.shift();
    if (!next) return;
    active++;
    try {
      next.resolvable.resolve(await cb(...next.args));
    } catch (error) {
      next.resolvable.reject(error);
    } finally {
      active--;
      void processQueue();
    }
  }

  return function throttledFunction(...args: TArgs): Promise<TReturn> {
    const resolvable = Promise.withResolvers<TReturn>();
    queue.push({ args, resolvable });
    void processQueue();
    return resolvable.promise;
  };
}

export function assertIsValidParallel(parallelCount: number) {
  if (!Number.isInteger(parallelCount)) {
    throw new RangeError(
      `parallelCount must be an integer but got ${parallelCount}`,
    );
  }
  if (parallelCount <= 0) {
    throw new RangeError(
      `parallelCount must be greater than 0, but got ${parallelCount}`,
    );
  }
  if (parallelCount > 50) {
    throw new RangeError(
      `parallelCount must be 50 or less, but got ${parallelCount}`,
    );
  }
}
