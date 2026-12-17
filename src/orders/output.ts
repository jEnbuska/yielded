import type {
  IOperatorInput,
  IOperatorSelf,
  IRunBlock,
  IRunOperator,
} from "../runner/protocol.ts";
import { createRunner, type IRunner } from "../runner/runner.ts";

/** A runner's work on one item, or on what it gives before the first. */
type ITurn = {
  runner: IRunner;
  /** What it has to give, until it is this turn's time. */
  output?: { data: unknown };
  /** The runner needs another item, or has finished. */
  isOver: boolean;
  failure?: { error: unknown };
};

/**
 * `order: "output"`: the items overtake each other inside, but go out in the
 * order they came in. One that is ready early waits, and its runner with it,
 * so no more than `count` items are ever held.
 */
export function* runOutputOrdered(
  copies: IRunOperator<any>[],
  count: number,
  self: IOperatorSelf,
): IRunBlock {
  const runners: IRunner[] = [];
  /** In the order the items came in. Only the first one's go out. */
  const turns: ITurn[] = [];
  /** Runners that need the next item, and how to give it to them. */
  const free: ((input: IOperatorInput) => void)[] = [];
  let finished = 0;
  let isEnded = false;
  let hasFailed = false;

  const start = () => {
    let turn: ITurn;
    const takeTurn = () => {
      turn = { runner, isOver: false };
      turns.push(turn);
    };
    const runner = createRunner(copies, {
      onReady: self.onReady,
      onWant() {
        turn.isOver = true;
        free.push((input) => {
          takeTurn();
          runner.give(input);
          self.onReady();
        });
      },
      onOutput(output) {
        if (output.done) {
          finished++;
          turn.isOver = true;
        } else turn.output = { data: output.value };
      },
    });
    runners.push(runner);
    return () => {
      takeTurn();
      runner.ask();
      self.onReady();
    };
  };

  /** The one to go on: the furthest down, and of those the first item. */
  const next = () => {
    let best: ITurn | undefined;
    for (const turn of turns) {
      // A runner can be on its next turn while an earlier one waits in line.
      if (turn.isOver) continue;
      if (turn.runner.furthest() > (best?.runner.furthest() ?? -1)) best = turn;
    }
    return best;
  };
  self.goOn = () => {
    const turn = next();
    try {
      turn?.runner.goOn();
    } catch (error) {
      // It waits for its time, like an item. Those after it are dropped.
      turn!.failure = { error };
      hasFailed = true;
      for (const { runner } of turns.splice(turns.indexOf(turn!) + 1)) {
        runner.close();
      }
      turn!.runner.fail(error);
    }
    if (next()) self.onReady();
    return true;
  };

  // One that checks something in its generator throws here.
  const ask = start();
  try {
    // Nothing is run before the first read.
    yield { type: "TAP", data: undefined };
    ask();
    while (true) {
      while (turns[0]?.isOver) turns.shift();
      const first = turns[0];
      if (first?.output) {
        const { data } = first.output;
        yield { type: "WRITE", data };
        first.output = undefined;
        first.runner.ask();
        self.onReady();
      } else if (first?.failure) {
        throw first.failure.error;
      } else if (isEnded && !hasFailed && free.length > 0) {
        free.shift()!({ done: true, value: undefined });
      } else if (
        !next() &&
        !isEnded &&
        !hasFailed &&
        free.length === 0 &&
        runners.length < count
      ) {
        start()();
      } else if (finished === runners.length) {
        return;
      } else {
        const wantsItem = !isEnded && !hasFailed && free.length > 0;
        const input: IOperatorInput | undefined = yield {
          type: "WAIT",
          wantsItem,
          isIdle: free.length + finished === runners.length,
        };
        if (input?.done) isEnded = true;
        else if (input && !hasFailed) free.shift()!(input);
      }
    }
  } catch (error) {
    for (const runner of runners) runner.fail(error);
    throw error;
  } finally {
    for (const runner of runners) runner.close();
  }
}
