import { createRunner, type IRunner, type ITurn } from "../runner/runner.ts";
import type { ICrew, ICrewOptions } from "./crew.ts";

/** A runner with its own copy of the operators. */
type IWorker = { runner: IRunner };

/**
 * Several runners, up to `concurrent`, each with its own copy of the operators and
 * one item at a time. None waits for another, so they overtake each other, and
 * what is ready goes out: the order `"unordered"`.
 */
export function createPool({
  operators,
  concurrent,
  onReady,
}: ICrewOptions): ICrew {
  /** Every runner that hasn't returned. */
  let workers: IWorker[] = [];
  /** Those with something to give, in the order they were ready. */
  let ready: IWorker[] = [];
  let started = 0;
  /** No more items come, or are needed. */
  let isEnded = false;
  let hasFailed = false;

  const start = () => {
    workers.push({ runner: createRunner(operators, onReady) });
    started++;
    workers.at(-1)!.runner.ask();
  };
  // One that checks something in its generator throws here.
  start();

  /** One that takes an item now. */
  const taker = () => workers.find(({ runner }) => runner.wantsItem());
  const leave = (leaving: (worker: IWorker) => boolean) => {
    workers = workers.filter((worker) => !leaving(worker));
  };

  const item = ({ runner }: IWorker) => {
    const output = runner.output();
    return output && !output.done ? { data: output.value } : undefined;
  };
  /** What a runner gives next: its item, or its error after that. */
  const outputOf = (worker: IWorker) => item(worker) ?? worker.runner.failure();

  /** Finds out what it has after it went on. */
  const place = (worker: IWorker) => {
    const { runner } = worker;
    if (runner.hasFailed() && !hasFailed) {
      // Its error goes out after what is ready, and nothing else is begun.
      hasFailed = true;
      const stays = (other: IWorker) =>
        other === worker || ready.includes(other);
      for (const other of workers) if (!stays(other)) other.runner.close();
      leave((other) => !stays(other));
    }
    if (outputOf(worker) && !ready.includes(worker)) ready.push(worker);
    if (runner.hasFailed() || !runner.output()?.done) return;
    leave((other) => other === worker);
    // An operator in it has returned by itself, so it needs no new item.
    // The runners that have one go on.
    if (isEnded) return;
    isEnded = true;
    const spare = workers.filter(
      (other) => other.runner.wantsItem() && !ready.includes(other),
    );
    for (const { runner: other } of spare) other.close();
    leave((other) => spare.includes(other));
  };
  const goOn = (worker: IWorker, turn: ITurn) => {
    turn.take();
    place(worker);
  };

  const output = () => ready[0] && outputOf(ready[0]);

  return {
    nextTurn() {
      let furthest: { worker: IWorker; turn: ITurn } | undefined;
      for (const worker of workers) {
        const turn = worker.runner.nextTurn();
        if (turn && !(furthest && turn.at <= furthest.turn.at)) {
          furthest = { worker, turn };
        }
      }
      if (furthest) {
        const { worker, turn } = furthest;
        return { at: turn.at, take: () => goOn(worker, turn) };
      }
      const canStart = !isEnded && !hasFailed && started < concurrent;
      if (!canStart || taker() || output()) return undefined;
      return { at: 0, take: start };
    },
    wantsItem: () => !hasFailed && !!taker(),
    give(input) {
      if (input.done) isEnded = true;
      taker()!.runner.give(input);
    },
    output,
    take() {
      const { runner } = ready.shift()!;
      runner.take();
      runner.ask();
    },
    isIdle: () => workers.every(({ runner }) => runner.isIdle()),
    isDone: () => workers.length === 0,
    close() {
      for (const { runner } of workers) runner.close();
    },
    fail(error) {
      for (const { runner } of workers) runner.fail(error);
    },
  };
}
