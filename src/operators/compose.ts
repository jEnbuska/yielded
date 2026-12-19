import { asMany } from "../crews/stations.ts";
import { createOperators, splitOptions } from "../runner/options.ts";
import {
  close,
  fail,
  isStopping,
  unexpectedMessage,
  type IAnyOperator,
  type ICreateOperator,
  type IOperatorResult,
  type IYieldedHandleNext,
} from "../runner/protocol.ts";
import { assertIsCallback } from "../utils/callback.ts";
import { isPromiseLike } from "../utils/isPromiseLike.ts";

/**
 * `Yielded.compose(…operators, { concurrent })`: an operator like any other,
 * made of several, which reads what the first of them reads and writes what
 * the last one writes. `concurrent` is how many items it works on at once,
 * or that with the order they go on in, `[count, order]`.
 *
 * It is a generator, as every operator is: it reads an item, takes it
 * through its own generators of the operators in it, and writes what comes
 * out. The line it is in has `concurrent` generators of it, and that count
 * is all the line knows of it. It has no runners: those of the line make
 * the calls.
 *
 * Its generators share what an operator remembers, such as what `take` has
 * left or an `index`. Each takes one item at a time through its operators,
 * so with a count above 1 an operator in it sees the items in the order
 * they get to it, not in the source's.
 */
export function compose<TIn, TOut>(
  ...rest: unknown[]
): ICreateOperator<TIn, TOut> {
  const { operators, concurrent, order } = splitOptions(rest);
  for (const operator of operators) {
    assertIsCallback("compose", "operator", operator);
  }
  // Of the options of what it is in, its signal is for the operators in it,
  // and its order only says what theirs is.
  return function createCompose({ signal, order: outer, concurrent: runners }) {
    // Each of its generators is in a runner's call while it has an item. The
    // only runner would never bring it a second one.
    if (concurrent > 1 && runners === 1) {
      throw new TypeError(
        `compose: { concurrent: ${concurrent} } needs more than one runner around it, but it is run by one, which stays with it while it has an item. Give the pipeline a concurrent of 2 or more, in an order other than "unordered", and don't put it in another compose`,
      );
    }
    // Each of its generators has its own of the operators in it, as each
    // runner of an unordered crew has. So with a count above 1 nothing in
    // it gets its items in order, whatever its own order.
    const inner = outer === "unordered" || concurrent > 1 ? "unordered" : order;
    // Once, so that its generators share what an operator remembers. Each
    // has one item at a time, so one runner runs what is in it.
    const runs = createOperators(operators, {
      signal,
      order: inner,
      concurrent: 1,
    });
    const last = runs.length - 1;

    async function* composed(
      isStopped: () => boolean,
    ): AsyncGenerator<IYieldedHandleNext<TOut>, void, any> {
      /** Its generators that haven't returned, by the operators' indexes. */
      const ops: (IAnyOperator | undefined)[] = runs.map(() => undefined);
      /** Those that were told that no more items come. */
      const ended = new WeakSet<IAnyOperator>();
      /** All of them have returned, so it needs no more items. */
      let isFinished = false;
      let failure: { error: unknown } | undefined;

      /**
       * Takes what operator `index` answered through those after it, one
       * call at a time, until it wants an item again. Yields what the last
       * one writes.
       */
      async function* settle(index: number, first: IOperatorResult) {
        let answer = first;
        // Those in the middle of an item: each waits for the one after it.
        const busy = [index];
        while (busy.length > 0 && !isStopped()) {
          const at = busy.at(-1)!;
          const op = ops[at]!;
          // Optional, for a bare `yield`.
          const message = answer.value;
          const asksAfterEnd = message?.type === "READ" && ended.has(op);
          if (asksAfterEnd) await close(op);
          if (answer.done || asksAfterEnd) {
            // It has returned. Nobody gets to what those before it have,
            // and those after it get the end, each in its turn.
            for (let prior = at; prior >= 0; prior--) {
              const before = ops[prior];
              ops[prior] = undefined;
              if (before && before !== op) await close(before);
            }
            busy.length = 0;
            const next = ops[at + 1];
            if (!next) {
              isFinished = true;
              return;
            }
            ended.add(next);
            busy.push(at + 1);
            answer = await next.return();
          } else if (message?.type === "READ") {
            // It is through with its item: the one before it goes on.
            busy.pop();
            const before = ops[busy.at(-1) ?? -1];
            if (before) answer = await before.next();
          } else if (message?.type === "WRITE") {
            if (at === last) {
              // The line awaits a Promise it writes, as for any operator.
              yield message as IYieldedHandleNext<TOut>;
              answer = await op.next();
              continue;
            }
            // A Promise is awaited here, so the next operator never reads one.
            const data = isPromiseLike(message.data)
              ? await message.data
              : message.data;
            if (isStopped()) return;
            busy.push(at + 1);
            answer = await ops[at + 1]!.next(data);
          } else throw unexpectedMessage(message);
        }
      }

      try {
        try {
          // Starts its operators' generators, the last one's first, as a
          // line does: one that returns at once needs no item, so those
          // before it are never started.
          for (let index = last; index >= 0 && !isFinished; index--) {
            const op = runs[index]!();
            ops[index] = op;
            yield* settle(index, await op.next());
          }
          while (!isFinished) {
            // One that was stopped in the middle of an item is told so here.
            const item = yield { type: "READ" };
            yield* settle(0, await ops[0]!.next(item));
          }
        } catch (error) {
          failure = { error };
          throw error;
        } finally {
          // No more items come: its operators get the end, and what they
          // still hold goes on. Not when it was dropped or has failed.
          const first = ops.findIndex((op) => op);
          if (!failure && !isStopped() && first !== -1) {
            const op = ops[first]!;
            ended.add(op);
            yield* settle(first, await op.return());
          }
        }
      } catch (error) {
        for (const op of ops.toReversed()) if (op) await fail(op, error);
        throw error;
      } finally {
        for (const op of ops.toReversed()) if (op) await close(op);
      }
    }

    /** Starts one of its generators, which can tell that it was stopped. */
    const run = () => {
      const self: IAnyOperator = composed(() => isStopping(self));
      return self;
    };
    return asMany(run, { copies: concurrent, anyOrder: order === "unordered" });
  };
}
