import type { IPipelineSource } from "../generators/source.ts";

/** Calls `return()` on `iterator`, without leaving a rejection unhandled. */
export function close(iterator: IteratorObject<any> | AsyncIterator<any>) {
  const result = iterator.return?.();
  // The pipeline is being closed because it settled or was aborted: an error
  // from a source's `finally` here has no caller left to reach.
  if (result instanceof Promise) result.catch(() => {});
}

/**
 * The base of every resolver: it holds the pipeline's last step and what
 * holds its signal. A resolver stops or closes the pipeline once it settles:
 * `SyncResolversDisposableParent` and `AsyncResolversDisposableParent` do
 * that for their flows.
 */
export class ResolversDisposableParent<
  T extends IteratorObject<any> | AsyncGenerator<any>,
> {
  protected readonly generator: T;

  protected readonly source?: IPipelineSource;

  constructor(generator: T, source?: IPipelineSource) {
    this.generator = generator;
    this.source = source;
  }
}
