// Starting the operators of a pipeline.
import { ignoreError } from "../utils/ignoreError.ts";
import type { ICreateOperator, IYieldedOperatorOptions } from "./protocol.ts";
import { createRunner, type IRunner, type IRunnerEvents } from "./runner.ts";
import { isIterator } from "./source.ts";

/** Starts a pipeline's operators, and closes its source if one throws. */
export function startPipeline(
  source: unknown,
  operators: ICreateOperator<any>[],
  options: IYieldedOperatorOptions,
  events: IRunnerEvents,
): IRunner {
  try {
    return createRunner(
      operators.map((operator) => operator(options)),
      events,
    );
  } catch (error) {
    // Nothing is opened yet, but a source that is an iterator was given open.
    // `error` is what is thrown, also if closing it throws or rejects.
    if (isIterator(source)) {
      new Promise((settle) => settle(source.return?.())).catch(ignoreError);
    }
    throw error;
  }
}
