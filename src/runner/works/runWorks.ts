// The pipeline of a "one-per-step" or an "unordered" order: `concurrent`
// runners over one matrix of work.
//
// `works[step][copy]` has a `PipelineWork` for each generator: the last
// operator's copies first, and the source's one work at the end
// (`initWork`). A runner (`startWork`) looks from the start for something
// to do, so the work furthest down goes on first. While it waits for a call
// it made, it does nothing else, so the number of runners is the limit of
// items in work at once. A step whose copies are all done is taken out with
// all that is above it, and the pipeline is done when every runner has
// returned.

import { removeAt } from "../../utils/array.ts";
import { ignoreError } from "../../utils/error.ts";
import type { SplitYieldedOptions } from "../options.ts";
import { initWork } from "./initWork.ts";
import { PipelineWork } from "./PipelineWork.ts";
import { startWork } from "./startWork.ts";
import { startWork2 } from "./startWork2.ts";

/**
 * The pipeline of a "one-per-step" or an "unordered" order: `concurrent`
 * runners (`startWork`) over the same `works`, and the items they yield, as
 * they come. Nothing runs before the first read, which starts the works
 * (`initWork`).
 *
 * Each time round, every runner with no call pending is called, and the
 * first call to answer ends the wait: what the runners have yielded by then
 * goes to the reader, and a runner that has returned is taken out. A call
 * stays in `pending` until it answers, so a slow runner is never called
 * twice, and its error is found by the wait of whichever round it comes in.
 * An abort ends the wait at once.
 */
export async function* runWorks(
  source: Iterator<unknown> | AsyncIterator<unknown>,
  options: SplitYieldedOptions,
): AsyncGenerator<unknown, undefined, void> {
  const aborted = Promise.withResolvers<never>();
  const { signal } = options;
  const onAbort = () => aborted.reject(signal.reason);
  // Nobody may be waiting for it.
  aborted.promise.catch(ignoreError);
  signal.addEventListener("abort", onAbort);
  let generators: Array<AsyncGenerator<unknown, void, void>> = [];
  let pending = new Map<AsyncGenerator, Promise<IteratorResult<unknown>>>();
  let starting: Promise<PipelineWork[][]> | undefined;
  try {
    signal.throwIfAborted();
    starting = initWork(source, options);
    const works = await Promise.race([starting, aborted.promise]);
    for (let i = 0; i < options.concurrent; i++) {
      generators.push(
        options.order === "many-per-step"
          ? startWork2(works)
          : startWork(works),
      );
    }

    let resolved: unknown[] = [];
    while (generators.length) {
      for (const generator of generators) {
        if (pending.has(generator)) continue;
        pending.set(
          generator,
          generator.next().then((result) => {
            pending.delete(generator);
            if (result.done) {
              removeAt(generators, generators.indexOf(generator));
            } else {
              resolved.push(result.value);
            }
            return result;
          }),
        );
      }
      await Promise.race([...pending.values(), aborted.promise]);
      signal.throwIfAborted();
      const results = resolved;
      resolved = [];
      yield* results;
    }
  } finally {
    // Or a signal that lives on would keep the pipeline.
    signal.removeEventListener("abort", onAbort);
    // Every generator that is left is closed, the source's included. After
    // an abort during `initWork`, that is once the works have started.
    const closing = starting?.then((works) =>
      Promise.all(works.flat().map(PipelineWork.closeWork)),
    );
    // After an abort nothing waits for the source, which may never close.
    if (signal.aborted) closing?.catch(ignoreError);
    else await closing;
  }
}
