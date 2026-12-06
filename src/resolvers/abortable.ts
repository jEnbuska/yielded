import { type PipelineSignal, whenAborted } from "../general/PipelineSignal.ts";
import { close } from "./ResolversDisposableParent.ts";
import { ignoreError } from "../general/utils/ignoreError.ts";

/**
 * Runs `run`, but rejects with the user's signal's reason if it aborts before
 * `run` starts, while it runs or by the time it settles: the async and
 * parallel resolvers don't wait for the items in progress. The caller closes
 * the pipeline.
 */
export async function abortable<TReturn>(
  signal: PipelineSignal,
  run: () => Promise<TReturn>,
): Promise<TReturn> {
  signal.throwIfAborted();
  const { promise: aborted, reject } = Promise.withResolvers<never>();
  // It's only ever raced: don't report it as unhandled when nothing waits.
  aborted.catch(ignoreError);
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
    running.catch(ignoreError);
    const result = await Promise.race([running, aborted]);
    signal.throwIfAborted();
    return result;
  } finally {
    stop();
  }
}

/**
 * Iterates `iterator`, the end of the pipeline, making each `next()` with
 * `abortable`, and closes it and calls `dispose` once the iteration ends.
 */
export async function* iterateAbortable<T>(
  signal: PipelineSignal,
  dispose: () => void,
  iterator: AsyncIterator<T>,
): AsyncGenerator<T, void, undefined> {
  try {
    while (true) {
      const result = await abortable(signal, () => iterator.next());
      if (result.done) return;
      yield result.value;
    }
  } finally {
    close(iterator);
    dispose();
  }
}
