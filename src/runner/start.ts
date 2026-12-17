// Starting the operators of a pipeline, or of a copy in a concurrent block.
import { ignoreError } from "../utils/ignoreError.ts";
import type {
  IAnyOperator,
  ICreateOperator,
  IOperatorResult,
  IRunOperator,
  IYieldedOperatorOptions,
} from "./protocol.ts";
import { isIterator } from "./source.ts";

export type IStarted = {
  generators: IAnyOperator[];
  /** The first message of each, until the loop gets to it. */
  started: (IOperatorResult | undefined)[];
};

/** Starts a copy of each operator, up to its first message. */
export function startOperators(operators: IRunOperator<any>[]): IStarted {
  const generators = operators.map((operator) => operator());
  // One that checks something in its generator throws here.
  const started = generators.map((generator) => generator.next());
  return { generators, started };
}

/** The same for a whole pipeline, whose source is closed if one throws. */
export function startPipeline(
  source: unknown,
  operators: ICreateOperator<any>[],
  options: IYieldedOperatorOptions,
): IStarted {
  try {
    return startOperators(operators.map((operator) => operator(options)));
  } catch (error) {
    // Nothing is opened yet, but a source that is an iterator was given open.
    // `error` is what is thrown, also if closing it throws or rejects.
    if (isIterator(source)) {
      new Promise((settle) => settle(source.return?.())).catch(ignoreError);
    }
    throw error;
  }
}
