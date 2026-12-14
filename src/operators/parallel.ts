import { toParallelCount } from "../utils/count.ts";
import type { IAnyOperator } from "../runner/step.ts";

const BLOCK = Symbol("Yielded.parallel");

/** What `Yielded.parallel(count, …)` is at runtime: its operators, as given. */
export type IParallelBlock = {
  [BLOCK]: { count: number; operators: unknown[] };
};

export function isParallelBlock(value: unknown): value is IParallelBlock {
  return typeof value === "object" && value !== null && BLOCK in value;
}

export function readParallelBlock(block: IParallelBlock) {
  return block[BLOCK];
}

/**
 * `Yielded.parallel(count, …operators)`: one operator made of its own. They
 * run as they would outside it, except that each `Yielded.await()` among
 * them has up to `count` items in flight at once and gives each on as it
 * settles, so not in the source's order. It makes the pipeline async, with or
 * without an await inside it.
 *
 * Its type is the operator it stands for (`IYieldedParallel` in
 * `overloads.ts`). The runner starts its operators and runs them as a
 * pipeline of their own (`runner/pipeline.ts`).
 */
export function parallel(
  parallelCount: number,
  ...operators: unknown[]
): IAnyOperator {
  const count = toParallelCount(parallelCount);
  const block: IParallelBlock = { [BLOCK]: { count, operators } };
  return block as unknown as IAnyOperator;
}
