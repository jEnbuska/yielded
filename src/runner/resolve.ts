import { ignoreError } from "../utils/ignoreError.ts";
import { END, type IYieldedResolver } from "./protocol.ts";

type IAnyResolver = IYieldedResolver<any, unknown>;

function failed(): never {
  throw new TypeError("A resolver asked for an item after the source ended");
}

/**
 * Runs a resolver over a sync pipeline: reads an item each time it asks for
 * one, and returns what it returns. A resolver that returns before the end,
 * or throws, closes the pipeline.
 */
export function resolveSync(
  stream: Iterator<unknown>,
  resolver: IAnyResolver,
): unknown {
  // A stream that throws is finished, so it isn't closed again.
  let closed = false;
  try {
    let state = resolver.next();
    while (!state.done) {
      if (closed) failed();
      closed = true;
      const result = stream.next();
      closed = result.done === true;
      state = resolver.next(result.done ? END : result.value);
    }
    if (!closed) stream.return?.();
    return state.value;
  } catch (error) {
    if (!closed) {
      try {
        stream.return?.();
      } catch (closeError) {
        ignoreError(closeError);
      }
    }
    throw error;
  }
}

/** The same over an async pipeline. The resolver itself stays sync. */
export async function resolveAsync(
  stream: AsyncIterator<unknown>,
  resolver: IAnyResolver,
): Promise<unknown> {
  let closed = false;
  try {
    let state = resolver.next();
    while (!state.done) {
      if (closed) failed();
      closed = true;
      const result = await stream.next();
      closed = result.done === true;
      state = resolver.next(result.done ? END : result.value);
    }
    if (!closed) await stream.return?.();
    return state.value;
  } catch (error) {
    if (!closed) await Promise.resolve(stream.return?.()).catch(ignoreError);
    throw error;
  }
}
