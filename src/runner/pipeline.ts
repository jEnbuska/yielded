// The runner: one loop, in a sync and an async form. It makes no iterator per
// operator. Reading a pipeline starts at its last operator and reads what
// that operator wants next:
//
// - an item: the loop steps back to the operator before it, and asks that
//   one, down to the input;
// - to give an item on: the loop steps forward and hands it to the next
//   operator, and out of the pipeline after the last;
// - nothing more: what is before it is closed, and the next one is told.
//
// So an operator that wants nothing, such as `take(0)`, never reaches the
// input.
import { ignoreError } from "../utils/ignoreError.ts";
import {
  over,
  type IAsyncPulled,
  type IResult,
  type IStep,
  type ISyncPulled,
} from "./step.ts";

/** A pipeline with no async source and no operator the runner awaits for. */
export function syncPipeline(input: ISyncPulled, steps: IStep[]): ISyncPulled {
  const last = steps.length - 1;
  /** Closes what operator `index` reads from, the nearest first. */
  const closeBefore = (index: number) => {
    for (let at = index - 1; at >= 0; at--) steps[at]!.close();
    input.close();
  };
  const next = (): IResult => {
    if (last < 0) return input.next();
    let index = last;
    while (true) {
      const step = steps[index]!;
      const action = step.read();
      if (action === "read") {
        if (index > 0) index--;
        else {
          const result = input.next();
          if (result.done) step.end();
          else step.give(result.value);
        }
      } else if (action === "done") {
        if (step.close()) closeBefore(index);
        if (index === last) return over;
        steps[++index]!.end();
      } else if (index === last) return { done: false, value: action.value };
      else steps[++index]!.give(action.value);
    }
  };
  const close = () => closeBefore(steps.length);
  return {
    next() {
      try {
        return next();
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
 * The same loop for an async pipeline. It awaits in three places: the input,
 * a value an operator marked `awaited`, and what an operator waits for.
 */
export function asyncPipeline(
  input: IAsyncPulled,
  steps: IStep[],
): IAsyncPulled {
  const last = steps.length - 1;
  const closeBefore = async (index: number) => {
    for (let at = index - 1; at >= 0; at--) steps[at]!.close();
    await input.close();
  };
  const next = async (): Promise<IResult> => {
    if (last < 0) return input.next();
    let index = last;
    while (true) {
      const step = steps[index]!;
      const action = step.read();
      if (action === "read") {
        if (index > 0) index--;
        else {
          const result = await input.next();
          if (result.done) step.end();
          else step.give(result.value);
        }
      } else if (action === "done") {
        if (step.close()) await closeBefore(index);
        if (index === last) return over;
        steps[++index]!.end();
      } else {
        const value = action.awaited ? await action.value : action.value;
        if (action.wait) step.give(value);
        else if (index === last) return { done: false, value };
        else steps[++index]!.give(value);
      }
    }
  };
  const close = () => closeBefore(steps.length);
  return {
    async next() {
      try {
        return await next();
      } catch (error) {
        await close().catch(ignoreError);
        throw error;
      }
    },
    close,
  };
}
