import { type PipeSignal, whenAborted } from "../general/PipeSignal.ts";
import { close } from "./ResolversDisposableParent.ts";

/**
 * Runs `run`, but rejects with the user's signal's reason, and calls
 * `dispose`, if it aborts before `run` starts, while it runs or by the time
 * it settles: the async and parallel resolvers don't wait for the items in
 * progress.
 */
export async function abortable<TReturn>(
  signal: PipeSignal,
  dispose: () => void,
  run: () => Promise<TReturn>,
): Promise<TReturn> {
  const throwIfAborted = () => {
    try {
      signal.throwIfAborted();
    } catch (reason) {
      dispose();
      throw reason;
    }
  };
  throwIfAborted();
  const { promise: aborted, reject } = Promise.withResolvers<never>();
  // It's only ever raced: don't report it as unhandled when nothing waits.
  aborted.catch(() => {});
  // The user's abort rejects with its reason. At the pipeline's own abort,
  // such as a parallel resolver's early stop, the run goes on.
  const stop = whenAborted(signal, () => {
    try {
      signal.throwIfAborted();
    } catch (reason) {
      reject(reason);
    }
  });
  try {
    const running = run();
    // Once the abort wins, the run's own outcome has nowhere to go.
    running.catch(() => {});
    const result = await Promise.race([running, aborted]);
    throwIfAborted();
    return result;
  } catch (error) {
    if (signal.aborted) dispose();
    throw error;
  } finally {
    stop();
  }
}

/**
 * Iterates `source`, the end of the pipeline, making each `next()` with
 * `abortable`, and closes it and calls `dispose` once the iteration ends.
 */
export async function* iterateAbortable<T>(
  signal: PipeSignal,
  dispose: () => void,
  source: AsyncIterator<T>,
): AsyncGenerator<T, void, undefined> {
  try {
    while (true) {
      const result = await abortable(signal, dispose, () => source.next());
      if (result.done) return;
      yield result.value;
    }
  } finally {
    close(source);
    dispose();
  }
}
