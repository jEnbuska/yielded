import {
  close,
  fail,
  goOn,
  unexpectedMessage,
  type IAnyOperator,
  type ICreateOperator,
  type IOperatorInput,
  type IOperatorResult,
  type IYieldedOperator,
} from "../runner/protocol.ts";
import { toParallelCount } from "../utils/count.ts";
import { map } from "./map.ts";

/** One copy of the block's operators, which takes one item at a time. */
type ICopy = {
  generators: IAnyOperator[];
  /** The first message of each, until the copy's work gets to it. */
  started: IOperatorResult[];
};

/**
 * `Yielded.parallel(count, …operators)`: an operator like any other, made of
 * its own, which takes what the first of them takes and gives what the last
 * one gives. It runs up to `count` copies of them, each with one item at a
 * time, and awaits their `RESOLVE`s itself. What it asks of the runner is the
 * first of these that it can:
 *
 * - WRITE: an item is ready, so give it on;
 * - READ: fewer than `count` items are in work, so there is room for one;
 * - RESOLVE: wait until less is in work: an item is ready, or was left out.
 *
 * So it gives the items in the order they're ready, not the source's. Anything
 * can run in it, but an operator that remembers the items before, such as
 * `take`, `batch` or an `index`, remembers those of its own copy.
 */
export function* parallel<TIn, TOut>(
  signal: AbortSignal,
  parallelCount: number,
  ...operators: ICreateOperator<any>[]
): IYieldedOperator<TIn, TOut> {
  const count = toParallelCount(parallelCount);
  if (operators.length === 0) operators = [() => map((item) => item)];
  const last = operators.length - 1;

  const copies: ICopy[] = [];
  const start = () => {
    const generators = operators.map((operator) => operator(signal));
    const started = generators.map((generator) => generator.next());
    const copy: ICopy = { generators, started };
    copies.push(copy);
    return copy;
  };

  /** Copies with an item to give. */
  const ready: { copy: ICopy; data: unknown }[] = [];
  /** Copies that need the next item. */
  const idle: ICopy[] = [];
  let working = 0;
  let failure: { error: unknown } | undefined;
  let lessWork = Promise.withResolvers<void>();

  /**
   * The loops of `Yielded.ts` over one copy, from its operator `index` on,
   * until the copy has an item to give, needs the next one or has finished.
   */
  const work = async (copy: ICopy, index: number, input: IOperatorInput) => {
    const { generators, started } = copy;
    working++;
    try {
      while (index <= last) {
        signal.throwIfAborted();
        const generator = generators[index]!;
        let result =
          started[index] ??
          (input.done ? generator.return() : generator.next(input.value));
        started[index] = undefined;

        // Stay at this operator while it only wants an answer.
        while (
          result.value?.type === "TAP" ||
          result.value?.type === "RESOLVE"
        ) {
          const { type, data } = result.value;
          const answer: unknown = type === "RESOLVE" ? await data : data;
          signal.throwIfAborted();
          result = generator.next(answer);
        }

        // Then move: back for an item, or on with one, or on with the end.
        const message = result.value;
        if (message?.type === "READ") {
          if (index === 0) return void idle.push(copy);
          index--;
          input = goOn;
          continue;
        }
        if (message?.type === "WRITE") {
          input = { done: false, value: message.data };
        } else if (result.done) {
          for (const before of generators.slice(0, index).reverse()) {
            close(before);
          }
          input = { done: true, value: undefined };
        } else {
          throw unexpectedMessage(message);
        }
        index++;
      }
      // Out after the last operator. A copy that has finished is done with.
      if (!input.done) ready.push({ copy, data: input.value });
    } catch (error) {
      failure ??= { error };
    } finally {
      working--;
      lessWork.resolve();
    }
  };

  let isReading = false;
  let isEnded = false;
  function* run(): IYieldedOperator<TIn, TOut> {
    while (true) {
      const output = ready.shift();
      if (output) {
        yield { type: "WRITE", data: output.data as TOut };
        if (!failure) void work(output.copy, last, goOn);
      } else if (failure) {
        throw failure.error;
      } else if (idle.length > 0) {
        let input: IOperatorInput = { done: true, value: undefined };
        if (!isEnded) {
          isReading = true;
          input = { done: false, value: yield { type: "READ" } };
          isReading = false;
          // One in work may have failed in the meantime.
          if (failure) continue;
        }
        void work(idle.shift()!, 0, input);
      } else if (copies.length < count && !isEnded) {
        void work(start(), last, goOn);
      } else if (working > 0) {
        lessWork = Promise.withResolvers();
        yield { type: "RESOLVE", data: lessWork.promise };
      } else return;
    }
  }

  const everyGenerator = () => copies.flatMap(({ generators }) => generators);
  // An operator that refuses its arguments throws here.
  const first = start();
  try {
    try {
      // Nothing is run before the first read.
      yield { type: "TAP", data: undefined };
      void work(first, last, goOn);
      yield* run();
    } catch (error) {
      // The read itself failed: the source didn't end.
      isReading = false;
      throw error;
    } finally {
      // The source ended at a READ: what is in work is still to be given.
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
