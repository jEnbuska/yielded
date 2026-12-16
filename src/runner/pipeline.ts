// The runner: one loop. It makes no iterator per operator and none around the
// source: the loop reads the source itself, and checks the signal as it goes.
// Reading a pipeline starts at its last operator and does what that operator
// wants next:
//
// - READ: the loop steps back to the operator before it, and asks that one.
//   Before the first operator is the source, at index -1;
// - WRITE: the loop steps forward and hands the item to the next operator,
//   and out of the pipeline after the last;
// - TAP: the operator gets its data back as it is;
// - RESOLVE: the loop awaits the data, and the operator gets what it gives;
// - nothing more: what is before it is closed, and the next one is told.
//
// So an operator that wants nothing, such as `take(0)`, never reaches the
// source.
import { ignoreError } from "../utils/ignoreError.ts";
import { isPromisedSource, open, type IAnyIterator } from "./source.ts";
import { unknownMessage, type IStep } from "./step.ts";

type IResult = IteratorResult<unknown, undefined>;
const over: IResult = { done: true, value: undefined };

export type IPipeline = ReturnType<typeof createPipeline>;

/**
 * The loop awaits the source and what an operator resolves, nothing else. It
 * checks the signal at every step and after each await, so an abort is seen
 * once what the loop is awaiting has settled, and nothing is given on after.
 */
export function createPipeline(
  source: unknown,
  steps: IStep[],
  signal: AbortSignal,
) {
  // A Promise's source is opened at the first read, once it has resolved.
  let iterator: IAnyIterator | undefined = isPromisedSource(source)
    ? undefined
    : open(source);
  // A source that has ended or thrown is finished, and isn't closed again.
  let isSourceOpen = true;
  const last = steps.length - 1;

  const closeSource = async () => {
    if (!isSourceOpen) return;
    isSourceOpen = false;
    await iterator?.return?.();
  };
  /** Closes what operator `index` reads from, the nearest first. */
  const closeBefore = async (index: number) => {
    for (let at = index - 1; at >= 0; at--) steps[at]!.close();
    await closeSource();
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
          if (last < 0) return result.done ? over : result;
          index = 0;
          if (result.done) steps[0]!.end();
          else steps[0]!.resume(result.value);
          continue;
        }
        const step = steps[index]!;
        const message = step.read();
        if (!message) {
          await closeBefore(index);
          if (index === last) return over;
          steps[++index]!.end();
          continue;
        }
        switch (message.type) {
          case "READ":
            index--;
            break;
          case "WRITE":
            if (index === last) return { done: false, value: message.data };
            steps[++index]!.resume(message.data);
            break;
          case "TAP":
            step.resume(message.data);
            break;
          case "RESOLVE": {
            const data: unknown = await message.data;
            if (!signal.aborted) step.resume(data);
            break;
          }
          default:
            throw unknownMessage(message);
        }
      }
      throw signal.reason;
    } catch (error) {
      for (let at = last; at >= 0; at--) steps[at]!.fail(error);
      await closeSource().catch(ignoreError);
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
