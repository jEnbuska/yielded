import type { PipeSignal } from "../general/PipeSignal.ts";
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
  const aborted = signal.listen();
  try {
    const running = run();
    // Once the abort wins, the run's own outcome has nowhere to go.
    running.catch(() => {});
    const result = await Promise.race([running, aborted.promise]);
    throwIfAborted();
    return result;
  } catch (error) {
    if (signal.aborted) dispose();
    throw error;
  } finally {
    aborted.stop();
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
