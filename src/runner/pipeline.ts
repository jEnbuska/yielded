// `createPipeline` checks the arguments of `Yielded(…)` and starts the
// pipeline: runners over the operators' work (works/).
import { splitYieldedArgs } from "./options.ts";
import type { ICreateOperator } from "./protocol.ts";
import { pipelineMethods } from "./result.ts";
import { asOpenSource, assertIsSource, closeIterableSource } from "./source.ts";
import { runWorks } from "./works/runWorks.ts";
import type {
  IYieldedOptions,
  IYieldedPipeline,
  IYieldedSource,
} from "../types.ts";

/**
 * The pipeline of `Yielded(source, …operators, options?)`. Its arguments
 * are checked when it is called, and nothing runs before the first `next()`.
 *
 * `runWorks`, an async generator, is the pipeline, in every order. Its
 * first read calls every operator's `init`, starts their generators and
 * reads the source's first item (`initWork`).
 */
export function createPipeline(
  source: IYieldedSource,
  ...rest: (ICreateOperator<any> | IYieldedOptions)[]
): IYieldedPipeline<unknown> {
  assertIsSource(source);
  const { operators, concurrent, order, signal } = splitYieldedArgs(rest);

  // Runners over one array of work (works/runWorks.ts).
  const generator = runWorks(asOpenSource(source), {
    operators,
    concurrent,
    order,
    signal,
  });
  // A generator that was never read has no `finally` block to run, so
  // the source is closed here.
  let isRead = false;
  return Object.assign(Object.create(pipelineMethods), {
    next: async () => {
      signal.throwIfAborted();
      isRead = true;
      return generator.next();
    },
    return: async () => {
      if (!isRead) closeIterableSource(source);
      return generator.return(undefined);
    },
  });
}
