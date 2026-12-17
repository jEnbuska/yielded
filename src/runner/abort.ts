// How an abort interrupts what a pipeline is awaiting.

/**
 * Listens to `signal` for one pipeline, with one listener however much it
 * awaits. It awaits one thing at a time, so an abort rejects whatever that is.
 *
 * This isn't a `Promise.race` with one promise for the abort: each race would
 * leave a handler on that promise, which keeps its item until the pipeline
 * ends.
 */
export function listenForAbort(signal: AbortSignal) {
  let interrupt: (reason: unknown) => void = () => {};
  const onAbort = () => interrupt(signal.reason);
  signal.addEventListener("abort", onAbort);
  return {
    /** Awaits `value`, or rejects as soon as the signal is aborted. */
    orAbort<T>(value: T): Promise<Awaited<T>> {
      // A new one each time: a promise settles once, and nobody but its maker
      // can reject `value`.
      const { promise, resolve, reject } = Promise.withResolvers<Awaited<T>>();
      interrupt = reject;
      Promise.resolve(value).then(resolve, reject);
      // What gave `value` may have aborted it, before this was listening.
      if (signal.aborted) reject(signal.reason);
      return promise;
    },
    /** For when the pipeline ends, or a signal that lives on would keep it. */
    stopListening() {
      signal.removeEventListener("abort", onAbort);
    },
  };
}
