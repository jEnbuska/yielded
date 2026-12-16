import {
  close,
  fail,
  unexpectedMessage,
  type IAnyOperator,
  type ICreateOperator,
  type IOperatorResult,
  type IYieldedOperator,
} from "../runner/protocol.ts";
import { toParallelCount } from "../utils/count.ts";
import { map } from "./map.ts";

/** One copy of the block's operators, with at most one item in flight. */
type ICopy = {
  generators: IAnyOperator[];
  results: IOperatorResult[];
  index: number;
  /** Goes on with what it waited for, once that has settled. */
  resume?: () => IOperatorResult;
};

/**
 * `Yielded.parallel(count, …operators)`: an operator like any other, made of
 * its own, which takes what the first of them takes and gives what the last
 * one gives. It runs up to `count` copies of them, each with one item at a
 * time. When a copy waits for a `Yielded.resolve(…)`, the next copy reads the
 * next item, so up to `count` items are in flight at once, and each is given
 * on as it's ready, so not in the source's order.
 *
 * Anything can run in it. But an operator that remembers the items before,
 * such as `take`, `batch` or an `index`, remembers those of its own copy.
 */
export function* parallel<TIn, TOut>(
  parallelCount: number,
  ...operators: ICreateOperator<any>[]
): IYieldedOperator<TIn, TOut> {
  const count = toParallelCount(parallelCount);
  if (operators.length === 0) operators = [() => map((item) => item)];
  const last = operators.length - 1;

  const copies: ICopy[] = [];
  const start = () => {
    const generators = operators.map((operator) => operator());
    const results = generators.map((generator) => generator.next());
    const copy: ICopy = { generators, results, index: last };
    copies.push(copy);
    return copy;
  };
  // Every copy that isn't finished or waiting is in one of these two. Those
  // whose Promise has settled go first, in the order they did.
  const settled: ICopy[] = [];
  const idle = [start()];
  const inFlight = new Set<Promise<void>>();
  let isReading = false;
  let isEnded = false;

  const wait = (copy: ICopy, promise: unknown) => {
    const generator = copy.generators[copy.index]!;
    const waiting: Promise<void> = Promise.resolve(promise)
      .then(
        (data) => () => generator.next(data),
        (error: unknown) => () => {
          throw error;
        },
      )
      .then((resume) => {
        inFlight.delete(waiting);
        copy.resume = resume;
        settled.push(copy);
      });
    inFlight.add(waiting);
  };

  // The loop of `Yielded.ts`, for the copy whose turn it is.
  function* run(): IYieldedOperator<TIn, TOut> {
    while (true) {
      let copy = settled.shift() ?? idle.shift();
      if (!copy && !isEnded && copies.length < count) copy = start();
      if (!copy) {
        if (inFlight.size === 0) return;
        yield { type: "RESOLVE", data: Promise.race(inFlight) };
        continue;
      }
      const { generators, results, index, resume } = copy;
      if (resume) {
        copy.resume = undefined;
        results[index] = resume();
      }
      const { value: message } = (results[index] ??= generators[index]!.next());
      if (!message) {
        for (let at = index - 1; at >= 0; at--) close(generators[at]!);
        if (index === last) continue;
        copy.index++;
        results[copy.index] = generators[copy.index]!.return();
        idle.unshift(copy);
        continue;
      }
      if (message.type === "RESOLVE") {
        wait(copy, message.data);
        continue;
      }
      // It goes on before the others, so a block with nothing to await runs
      // all of its items through one copy, as they would run outside it.
      idle.unshift(copy);
      switch (message.type) {
        case "READ":
          if (index > 0) copy.index--;
          else if (isEnded) results[0] = generators[0]!.return();
          else if (settled.length === 0) {
            isReading = true;
            const item = yield message;
            isReading = false;
            results[0] = generators[0]!.next(item);
          }
          break;
        case "WRITE":
          results[index] = undefined;
          if (index === last) yield message as { type: "WRITE"; data: TOut };
          else {
            copy.index++;
            results[copy.index] = generators[copy.index]!.next(message.data);
          }
          break;
        case "TAP":
          results[index] = generators[index]!.next(message.data);
          break;
        default:
          throw unexpectedMessage(message);
      }
    }
  }

  const everyGenerator = () => copies.flatMap(({ generators }) => generators);
  try {
    try {
      // Its operators are started. They run from the first read on.
      yield { type: "TAP", data: undefined };
      yield* run();
    } catch (error) {
      // The read itself failed: the source didn't end.
      isReading = false;
      throw error;
    } finally {
      // The source ended at a READ: what is in flight is still to be given.
      if (isReading) {
        isReading = false;
        isEnded = true;
        yield* run();
      }
    }
  } catch (error) {
    for (const generator of everyGenerator()) fail(generator, error);
    throw error;
  } finally {
    for (const generator of everyGenerator()) close(generator);
  }
}
