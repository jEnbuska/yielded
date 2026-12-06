import { type IPipelineSignal, whenAborted } from "./PipelineSignal.ts";
import { close } from "./PipelineRunner.ts";
import { ignoreError } from "../utils/ignoreError.ts";

/**
 * Runs `run`, but rejects with the user's signal's reason if it aborts before
 * `run` starts, while it runs or by the time it settles: the async and
 * parallel resolvers don't wait for the items in progress. The caller closes
 * the pipeline.
 */
export async function abortable<TReturn>(
  signal: IPipelineSignal,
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
 * Aborts `signal` and waits for the source to close, then calls `dispose`.
 * It rejects with an error from closing the source.
 */
async function closeSourceThen(signal: IPipelineSignal, dispose: () => void) {
  try {
    await signal.abort();
  } finally {
    dispose();
  }
}

/**
 * Iterates `iterator`, the end of the pipeline, making each `next()` with
 * `abortable`, and closes it and calls `dispose` once the iteration ends.
 * A loop that ends without an error, at a `break` or at the end, waits for
 * the source to close and throws an error from closing it, as a `for await`
 * over the source would (#347). A loop that fails keeps its error.
 */
export async function* iterateAbortable<T>(
  signal: IPipelineSignal,
  dispose: () => void,
  iterator: AsyncIterator<T>,
): AsyncGenerator<T, void, undefined> {
  const closeAll = () => {
    close(iterator);
    dispose();
  };
  let failed = false;
  try {
    while (true) {
      const result = await abortable(signal, () => iterator.next());
      if (result.done) return;
      yield result.value;
    }
  } catch (error) {
    // The loop keeps its error, and doesn't wait for a step that may never
    // settle after the user's abort.
    failed = true;
    closeAll();
    throw error;
  } finally {
    // The source closes first: closing the steps first would close it too,
    // and drop its error.
    if (!failed) await closeSourceThen(signal, closeAll);
  }
}
