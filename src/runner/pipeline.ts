// `createPipeline` checks the arguments of `Yielded(…)` and starts the
// pipeline of their order: runners over the operators' work (works/), or
// lines of operators for "many-per-step" (lines/).
import { tryCatch } from "../utils/error.ts";
import { startPipeline } from "./lines/loop.ts";
import { close, inTurn, next } from "./lines/reader.ts";
import { createStation } from "./lines/state.ts";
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
 * - "one-per-step" and "unordered": `runWorks`, an async generator, is the
 *   pipeline. Its first read calls every operator's `init`, starts their
 *   generators and reads the source's first item (`initWork`).
 * - "many-per-step": lines of operators (lines/). Every operator's `init` is
 *   called here, so one that refuses the order throws at once. The first
 *   read begins the pipeline (`begin`), and from there on one loop (`loop`)
 *   does all there is to do each time something has changed (`takeTurns`).
 */
export function createPipeline(
  source: IYieldedSource,
  ...rest: (ICreateOperator<any> | IYieldedOptions)[]
): IYieldedPipeline<unknown> {
  assertIsSource(source);
  const { operators, concurrent, order, signal } = splitYieldedArgs(rest);

  // Runners over one array of work (works/runWorks.ts).
  if (order !== "many-per-step") {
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

  const [runOperators, error] = tryCatch(() =>
    operators.map((operator) => operator.init({ order, signal })),
  );
  if (error) {
    closeIterableSource(source);
    throw error;
  }

  // The source is opened here, when `Yielded` is called.
  const pipeline = startPipeline({
    source,
    stations: runOperators.map(createStation),
    concurrent,
    order,
    signal,
  });

  // Its own `next` and `return`, with the resolvers behind them.
  return Object.assign(Object.create(pipelineMethods), {
    next: () => inTurn(pipeline, next),
    return: () => inTurn(pipeline, close),
  });
}
