import { getAt } from "../../utils/array.ts";
import type { SplitYieldedOptions } from "../options.ts";
import { PipelineWork } from "./PipelineWork.ts";
import { sourceToOperator } from "./sourceToOperator.ts";

/**
 * Calls every operator's `init` and starts its generators, at the first
 * read, each up to what it says first, and then reads the source's first
 * item. If an operator has returned at once, as `take(0)` does, or has
 * failed, nothing is read: the runners close what is above it.
 *
 * In "many-per-step" and "unordered" an operator has `concurrent`
 * generators, or fewer when it says so itself (its own `concurrent`); in
 * "one-per-step" it has one
 * (`getOperatorWorkCopiesCount`).
 */
export async function initWork(
  source: Iterator<unknown> | AsyncIterator<unknown>,
  options: SplitYieldedOptions,
): Promise<PipelineWork[][]> {
  const matrix = createPipelineWorkMatrix(options);
  const operators = matrix.flat();
  await Promise.all(operators.map((work) => work.next()));
  // The last operator's first, so that a runner finds the work furthest down.
  matrix.reverse();
  const sourceWork = new PipelineWork(
    matrix.length,
    sourceToOperator(source),
    true,
  );
  matrix.push([sourceWork]);
  const wantsItems = !operators.some(
    (work) => PipelineWork.isDone(work) || PipelineWork.isThrown(work),
  );
  if (wantsItems) await sourceWork.next();
  return matrix;
}

function createPipelineWorkMatrix(options: SplitYieldedOptions) {
  const depth = options.operators.length;
  const works: PipelineWork[][] = new Array(depth);
  for (let i = 0; i < depth; i++) {
    const { init, concurrent } = getAt(options.operators, i);
    const total = getOperatorWorkCopiesCount(options, concurrent);
    const copies: PipelineWork[] = new Array(total);
    const run = init(options);
    for (let j = 0; j < total; j++) {
      copies[j] = new PipelineWork(depth - 1 - i, run());
    }
    works[i] = copies;
  }
  return works;
}

function getOperatorWorkCopiesCount(
  options: SplitYieldedOptions,
  opConcurrent: number | undefined,
) {
  if (options.order === "one-per-step") return 1;
  return Math.min(opConcurrent ?? options.concurrent, options.concurrent);
}
