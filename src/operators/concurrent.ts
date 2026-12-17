import {
  close,
  fail,
  goOn,
  unexpectedMessage,
  type ICreateOperator,
  type IOperatorInput,
  type IOperatorResult,
  type IYieldedOperator,
} from "../runner/protocol.ts";
import { startOperators, type IStarted } from "../runner/start.ts";
import { assertIsCallback } from "../utils/callback.ts";
import { toConcurrentCount } from "../utils/count.ts";
import { map } from "./map.ts";

/** One copy of the block's operators, which takes one item at a time. */
type ICopy = IStarted;

/**
 * `Yielded.concurrent(count, …operators)`: an operator like any other, made of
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
 * can run in it. The copies share what an operator remembers, such as what
 * `take` has left or an `index`, but it sees the items in the order they get
 * to it.
 */
export function concurrent<TIn, TOut>(
  concurrentCount: number,
  ...operators: ICreateOperator<any>[]
): ICreateOperator<TIn, TOut> {
  const count = toConcurrentCount(concurrentCount);
  for (const operator of operators) {
    assertIsCallback("concurrent", "operator", operator);
  }
  // A copy needs an operator to start at.
  if (operators.length === 0) operators = [map((item) => item)];
  const last = operators.length - 1;

  return function createConcurrent(options) {
    const { signal } = options;
    // Once, so that the copies share what an operator remembers.
    const runs = operators.map((operator) => operator(options));
    return function* runConcurrent() {
      const copies: ICopy[] = [];
      const start = () => {
        const copy = startOperators(runs);
        copies.push(copy);
        return copy;
      };

      /** Copies with an item to give. */
      const ready: { copy: ICopy; data: unknown }[] = [];
      /** Copies that need the next item. */
      const idle: ICopy[] = [];
      /** How many copies are running their operators, or awaiting for them. */
      let working = 0;
      /** In an object, because `undefined` can be thrown too. */
      let failure: { error: unknown } | undefined;
      /** What the runner awaits when there is nothing to give, nor room to read. */
      let lessWork = Promise.withResolvers<void>();

      /**
       * The loops of `Yielded.ts` over one copy, from its operator `index` on,
       * until the copy has an item to give, needs the next one or has finished.
       * Nothing awaits it and it never rejects: it leaves the copy in `ready` or
       * `idle`, or an error in `failure`, for `run` to find.
       */
      const work = async (
        copy: ICopy,
        index: number,
        input: IOperatorInput,
      ) => {
        const { generators, started } = copy;
        working++;
        try {
          while (index <= last) {
            signal.throwIfAborted();
            const generator = generators[index]!;
            const first = started[index];
            let result: IOperatorResult;
            if (first) {
              // Only once: from now on the operator itself says what is next.
              started[index] = undefined;
              result = first;
            } else if (input.done) {
              // The end is a return(), so a `finally` block can give what it holds.
              result = generator.return();
            } else {
              result = generator.next(input.value);
            }

            // Stay at this operator while it only wants an answer.
            while (
              result.value?.type === "TAP" ||
              result.value?.type === "RESOLVE"
            ) {
              const { type, data } = result.value;
              const answer: unknown = type === "RESOLVE" ? await data : data;
              // The abort may have come while it waited, and next() calls
              // callbacks.
              signal.throwIfAborted();
              result = generator.next(answer);
            }

            // Then move: on with the end, back for an item, or on with one.
            if (result.done) {
              for (const before of generators.slice(0, index).reverse()) {
                close(before);
              }
              index++;
              input = { done: true, value: undefined };
              continue;
            }
            // Optional, for a bare `yield`.
            const message = result.value;
            switch (message?.type) {
              case "READ":
                if (index === 0) {
                  // Only `run` can read, and it does so for one copy at a time.
                  idle.push(copy);
                  return;
                }
                index--;
                input = goOn;
                break;
              case "WRITE":
                index++;
                input = { done: false, value: message.data };
                break;
              default:
                throw unexpectedMessage(message);
            }
          }
          // Out after the last operator. A copy that has finished is done with.
          if (!input.done) ready.push({ copy, data: input.value });
        } catch (error) {
          // The first one is the one to report.
          failure ??= { error };
        } finally {
          working--;
          lessWork.resolve();
        }
      };

      /**
       * Whether this generator is stopped at its READ. A return() there means that
       * the source has ended, and anywhere else that the block is being closed.
       */
      let isReading = false;
      let isEnded = false;
      function* run(): IYieldedOperator<TIn, TOut> {
        while (true) {
          const output = ready.shift();
          if (output) {
            yield { type: "WRITE", data: output.data as TOut };
            // After a failure, what is ready is given, but nothing more is started.
            if (!failure) void work(output.copy, last, goOn);
          } else if (failure) {
            throw failure.error;
          } else if (idle.length > 0) {
            let input: IOperatorInput = { done: true, value: undefined };
            if (!isEnded) {
              // The copy stays in `idle` meanwhile: if the source ends here, it is
              // told so with the others.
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
            // A new one each time, since the last one has resolved.
            lessWork = Promise.withResolvers();
            yield { type: "RESOLVE", data: lessWork.promise };
          } else return;
        }
      }

      const everyGenerator = () =>
        copies.flatMap(({ generators }) => generators);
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
        // A copy that still awaits something finds its operators closed, so it
        // calls no further callback.
        for (const generator of everyGenerator()) close(generator);
      }
    };
  };
}
