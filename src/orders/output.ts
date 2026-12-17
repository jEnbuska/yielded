import type {
  IOperatorInput,
  IOperatorSelf,
  IRunBlock,
  IRunOperator,
} from "../runner/protocol.ts";
import { createRunner, type IRunner } from "../runner/runner.ts";

type IWorker = {
  runner: IRunner;
  /** It can take an item, once it has nothing else in work. */
  wantsItem: boolean;
  /** What it has to give, once it is the first in line. */
  output?: { data: unknown };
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
  /** Those with an item, in the order the items came in. */
  const busy: IWorker[] = [];
  /** Those that need one. */
  const free: IWorker[] = [];
  let started = 0;
  /** An item that came when nobody was free for it any more. */
  let arrived: IOperatorInput | undefined;
  let isEnded = false;
  let hasFailed = false;

  const leave = (worker: IWorker) => busy.splice(busy.indexOf(worker), 1);
  const start = () => {
    const worker: IWorker = {
      wantsItem: false,
      runner: createRunner(copies, {
        onReady: self.onReady,
        onWant: () => (worker.wantsItem = true),
        onOutput(output) {
          if (output.done) leave(worker);
          else worker.output = { data: output.value };
        },
      }),
    };
    started++;
    busy.push(worker);
    return worker;
  };
  const ask = ({ runner }: IWorker) => {
    runner.ask();
    self.onReady();
  };
  const give = (input: IOperatorInput) => {
    const worker = free.shift()!;
    worker.wantsItem = false;
    busy.push(worker);
    worker.runner.give(input);
    self.onReady();
  };

  /** The one to go on: the furthest down, and of those the first in line. */
  const next = () => {
    let best: IWorker | undefined;
    for (const worker of busy) {
      const furthest = worker.runner.furthest();
      if (furthest > (best?.runner.furthest() ?? -1)) best = worker;
    }
    return best;
  };
  self.goOn = () => {
    const worker = next();
    if (worker) {
      try {
        worker.runner.goOn();
        // A block in it can want an item while it still works on others, and
        // then nobody could tell whose item it gives.
        if (worker.wantsItem && !worker.output && worker.runner.isIdle()) {
          leave(worker);
          free.push(worker);
        }
      } catch (error) {
        // It waits for its time, like an item. Those after it are dropped.
        worker.failure = { error };
        hasFailed = true;
        worker.runner.fail(error);
        const after = busy.splice(busy.indexOf(worker) + 1);
        for (const { runner } of [...after, ...free]) runner.close();
        free.length = 0;
      }
    }
    if (next()) self.onReady();
    return true;
  };

  // One that checks something in its generator throws here.
  const worker = start();
  try {
    // Nothing is run before the first read.
    yield { type: "TAP", data: undefined };
    ask(worker);
    while (true) {
      const first = busy[0];
      const canStart = !isEnded && !hasFailed && started < count;
      if (first?.output) {
        yield { type: "WRITE", data: first.output.data };
        first.output = undefined;
        ask(first);
      } else if (first?.failure) {
        throw first.failure.error;
      } else if (arrived && !hasFailed && free.length > 0) {
        give(arrived);
        arrived = undefined;
      } else if (isEnded && !hasFailed && free.length > 0) {
        give({ done: true, value: undefined });
      } else if (canStart && !next() && free.length === 0) {
        ask(start());
      } else if (busy.length + free.length === 0) {
        return;
      } else {
        const input: IOperatorInput | undefined = yield {
          type: "WAIT",
          wantsItem: !isEnded && !hasFailed && !arrived && free.length > 0,
          isIdle: busy.length === 0 && !arrived,
        };
        if (input?.done) isEnded = true;
        else if (input) arrived = input;
      }
    }
  } catch (error) {
    for (const { runner } of [...busy, ...free]) runner.fail(error);
    throw error;
  } finally {
    for (const { runner } of [...busy, ...free]) runner.close();
  }
}
