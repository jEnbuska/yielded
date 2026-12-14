// The runner: a pipeline pulls. Reading it asks its last operator for an
// item, which pulls from the operator before it when it needs one, back to
// the input. So an operator that needs nothing, such as `take(0)`, pulls
// nothing, and the input is never read.
import { ignoreError } from "../utils/ignoreError.ts";
import { asyncStage, parallelStage } from "./stages.ts";
import {
  over,
  type IAsyncPulled,
  type IResult,
  type IStep,
  type ISyncPulled,
} from "./step.ts";

/** One operator of an async pipeline. A parallel block is one of them. */
export type IAsyncStep = IStep | IParallelSteps;
/** `Yielded.parallel(count, …operators)`, its operators started. */
type IParallelSteps = { parallelCount: number; steps: IAsyncStep[] };

/**
 * A pipeline with no async input, `Yielded.await()` or `Yielded.parallel`.
 * The runner reads each operator's message itself, from the last one back.
 */
export function syncPipeline(input: ISyncPulled, steps: IStep[]): ISyncPulled {
  /** Closes what operator `index` pulls from, the nearest first. */
  const closeBefore = (index: number) => {
    for (let at = index - 1; at >= 0; at--) steps[at]?.close();
    input.close();
  };
  /**
   * The next item out of operator `index`. When the operator asks for an
   * item, it is pulled from the operator before it, and for the first one
   * from the input.
   */
  const pull = (index: number): IResult => {
    // Checked first: reading an array at -1 is slow.
    const step = index < 0 ? undefined : steps[index];
    if (!step) return input.next();
    while (true) {
      const action = step.read();
      if (action === "done") {
        if (step.close()) closeBefore(index);
        return over;
      }
      if (action !== "read") return { done: false, value: action.value };
      step.give(pull(index - 1));
    }
  };
  const close = () => closeBefore(steps.length);
  return {
    next() {
      try {
        return pull(steps.length - 1);
      } catch (error) {
        try {
          close();
        } catch (closeError) {
          ignoreError(closeError);
        }
        throw error;
      }
    },
    close,
  };
}

/**
 * A pipeline that is async. A `Yielded.await()` has one item in flight, or
 * up to `parallelCount` inside a parallel block. A parallel block is one
 * operator here: a pipeline of its own, which pulls from the operator before
 * the block.
 */
export function asyncPipeline(
  input: IAsyncPulled,
  steps: IAsyncStep[],
  parallelCount: number,
): IAsyncPulled {
  const pull = (index: number): IResult | Promise<IResult> =>
    ((index < 0 ? undefined : stages[index]) ?? input).next();
  const closeBefore = async (index: number) => {
    for (let at = index - 1; at >= 0; at--) await stages[at]?.close();
    await input.close();
  };
  const stages: IAsyncPulled[] = steps.map((step, index) => {
    const before = {
      next: () => pull(index - 1),
      close: () => closeBefore(index),
    };
    if ("steps" in step) {
      return asyncPipeline(before, step.steps, step.parallelCount);
    }
    return step.isAwaited && parallelCount > 1
      ? parallelStage(step, before, parallelCount)
      : asyncStage(step, before);
  });
  const close = () => closeBefore(stages.length);
  return {
    async next() {
      try {
        return await pull(stages.length - 1);
      } catch (error) {
        await close().catch(ignoreError);
        throw error;
      }
    },
    close,
  };
}
