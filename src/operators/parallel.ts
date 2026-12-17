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
   * The loop of `Yielded.ts` over one copy, from its operator `index` on,
   * until the copy has an item to give, needs the next one or has finished.
   */
  const work = async (
    copy: ICopy,
    index: number,
    data?: unknown,
    isEnded = false,
  ) => {
    const { generators, started } = copy;
    working++;
    try {
      while (true) {
        signal.throwIfAborted();
        const generator = generators[index]!;
        const { done, value: message } =
          started[index] ??
          (isEnded ? generator.return() : generator.next(data));
        started[index] = undefined;
        data = undefined;
        isEnded = false;
        if (!message) {
          if (!done) throw unexpectedMessage(message);
          for (const before of generators.slice(0, index).reverse()) {
            close(before);
          }
          if (index === last) return;
          index++;
          isEnded = true;
          continue;
        }
        switch (message.type) {
          case "READ":
            if (index === 0) {
              idle.push(copy);
              return;
            }
            index--;
            break;
          case "WRITE":
            data = message.data;
            if (index === last) {
              ready.push({ copy, data });
              return;
            }
            index++;
            break;
          case "TAP":
            data = message.data;
            break;
          case "RESOLVE":
            data = await message.data;
            break;
          default:
            throw unexpectedMessage(message);
        }
      }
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
        if (!failure) void work(output.copy, last);
      } else if (failure) {
        throw failure.error;
      } else if (idle.length > 0) {
        let item: TIn | undefined;
        if (!isEnded) {
          isReading = true;
          item = yield { type: "READ" };
          isReading = false;
          // One in work may have failed in the meantime.
          if (failure) continue;
        }
        void work(idle.shift()!, 0, item, isEnded);
      } else if (copies.length < count && !isEnded) {
        void work(start(), last);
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
      void work(first, last);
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
