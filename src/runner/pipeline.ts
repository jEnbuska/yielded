// The runner: one loop, in a sync and an async form. It makes no iterator
// per operator and none around the source: the loop reads the source itself,
// and checks the signal as it goes. Reading a pipeline starts at its last
// operator and reads what that operator wants next:
//
// - an item: the loop steps back to the operator before it, and asks that
//   one. Before the first operator is the source, at index -1;
// - to give an item on: the loop steps forward and hands it to the next
//   operator, and out of the pipeline after the last;
// - nothing more: what is before it is closed, and the next one is told.
//
// So an operator that wants nothing, such as `take(0)`, never reaches the
// source.
import { ignoreError } from "../utils/ignoreError.ts";
import { isPromisedSource, open, type IAnyIterator } from "./source.ts";
import { over, type IResult, type IStep } from "./step.ts";

/**
 * A pipeline with no async source and no operator the runner awaits for. It
 * checks the signal before each read of the source: checking at every step
 * costs it a seventh of its speed, and only a read brings it new work.
 */
export function syncPipeline(
  source: unknown,
  steps: IStep[],
  signal: AbortSignal,
) {
  // `run` chose this loop, so the source has no async iterator.
  const iterator = open(source) as Iterator<unknown>;
  const last = steps.length - 1;
  // A source that has ended or thrown is finished, and isn't closed again.
  let isSourceOpen = true;
  /** Closes what operator `index` reads from, the nearest first. */
  const closeBefore = (index: number) => {
    for (let at = index - 1; at >= 0; at--) steps[at]!.close();
    if (!isSourceOpen) return;
    isSourceOpen = false;
    iterator.return?.();
  };
  return {
    next(): IResult {
      try {
        let index = last;
        while (true) {
          if (index < 0) {
            if (signal.aborted) throw signal.reason;
            isSourceOpen = false;
            const result = iterator.next();
            isSourceOpen = !result.done;
            if (last < 0) return result;
            index = 0;
            if (result.done) steps[0]!.end();
            else steps[0]!.give(result.value);
            continue;
          }
          const step = steps[index]!;
          const action = step.read();
          if (action === "read") index--;
          else if (action === "done") {
            if (step.close()) closeBefore(index);
            if (index === last) return over;
            steps[++index]!.end();
          } else if (index === last) {
            return { done: false, value: action.value };
          } else steps[++index]!.give(action.value);
        }
      } catch (error) {
        try {
          closeBefore(steps.length);
        } catch (closeError) {
          ignoreError(closeError);
        }
        throw error;
      }
    },
    return(): IResult {
      closeBefore(steps.length);
      return over;
    },
  };
}

/**
 * The same loop for an async pipeline. It awaits in three places: the source,
 * a value an operator marked `awaited`, and what an operator waits for. It
 * checks the signal at every step and after each await, so an abort is seen
 * once what the loop is awaiting has settled, and nothing is given on after.
 */
export function asyncPipeline(
  source: unknown,
  steps: IStep[],
  signal: AbortSignal,
) {
  // A Promise's source is opened at the first read, once it has resolved.
  let iterator: IAnyIterator | undefined = isPromisedSource(source)
    ? undefined
    : open(source);
  const last = steps.length - 1;
  let isSourceOpen = true;
  const closeBefore = async (index: number) => {
    for (let at = index - 1; at >= 0; at--) steps[at]!.close();
    if (!isSourceOpen) return;
    isSourceOpen = false;
    await iterator?.return?.();
  };
  const read = async (): Promise<IResult> => {
    try {
      let index = last;
      while (!signal.aborted) {
        if (index < 0) {
          isSourceOpen = false;
          iterator ??= open(await source);
          const result = await iterator.next();
          isSourceOpen = !result.done;
          if (signal.aborted) break;
          if (last < 0) return result;
          index = 0;
          if (result.done) steps[0]!.end();
          else steps[0]!.give(result.value);
          continue;
        }
        const step = steps[index]!;
        const action = step.read();
        if (action === "read") index--;
        else if (action === "done") {
          if (step.close()) await closeBefore(index);
          if (index === last) return over;
          steps[++index]!.end();
        } else {
          let value = action.value;
          if (action.awaited) {
            value = await value;
            if (signal.aborted) break;
          }
          if (action.wait) step.give(value);
          else if (index === last) return { done: false, value };
          else steps[++index]!.give(value);
        }
      }
      throw signal.reason;
    } catch (error) {
      await closeBefore(steps.length).catch(ignoreError);
      throw error;
    }
  };
  const close = async (): Promise<IResult> => {
    await closeBefore(steps.length);
    return over;
  };
  // One call runs at a time, in the order they were made: the loop is in
  // the middle of an operator while it awaits.
  let running: Promise<unknown> = Promise.resolve();
  const inTurn = (call: () => Promise<IResult>) => {
    const result = running.then(call);
    running = result.catch(ignoreError);
    return result;
  };
  return {
    next: () => inTurn(read),
    return: () => inTurn(close),
  };
}
