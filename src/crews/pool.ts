import { createRunner, type IRunner, type ITurn } from "../runner/runner.ts";
import type { ICrew, ICrewOptions } from "./crew.ts";

/** A runner with an item. */
type IWorker = { runner: IRunner; failure?: { error: unknown } };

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
  /** Those with an item. */
  let busy: IWorker[] = [];
  /** Those that need one. */
  let free: IWorker[] = [];
  /** Those with something to give, in the order they were ready. */
  let ready: IWorker[] = [];
  let started = 0;
  /** No more items come, or are needed. */
  let isEnded = false;
  let hasFailed = false;

  const start = () => {
    const worker = { runner: createRunner(operators, onReady) };
    started++;
    busy.push(worker);
    return worker;
  };
  // One that checks something in its generator throws here.
  start().runner.ask();

  const everyone = () => [...busy, ...free];
  const without = (workers: IWorker[], worker: IWorker) =>
    workers.filter((other) => other !== worker);

  /** Moves it to where it belongs after it went on. */
  const place = (worker: IWorker) => {
    const { runner, failure } = worker;
    const output = runner.output();
    if (failure || (output && !output.done)) {
      if (!ready.includes(worker)) ready.push(worker);
    } else if (output) {
      busy = without(busy, worker);
      free = without(free, worker);
      // An operator in it has returned by itself, so it needs no new item.
      // The runners that have one go on.
      if (isEnded) return;
      isEnded = true;
      for (const other of free) other.runner.close();
      free = [];
    } else if (runner.wantsItem()) {
      busy = without(busy, worker);
      if (!free.includes(worker)) free.push(worker);
    }
  };
  const goOn = (worker: IWorker, turn: ITurn) => {
    try {
      turn.take();
    } catch (error) {
      // It goes out after what is ready, and nothing else is begun.
      worker.failure = { error };
      hasFailed = true;
      for (const other of everyone()) {
        if (other === worker) other.runner.fail(error);
        else if (!ready.includes(other)) other.runner.close();
      }
      busy = [...ready, worker];
      free = [];
    }
    place(worker);
  };

  /** One can be busy with something else inside, and free again after it. */
  const taker = () => free.find(({ runner }) => runner.wantsItem());

  const output = () => {
    const worker = ready[0];
    if (!worker) return undefined;
    return worker.failure ?? { data: worker.runner.output()!.value };
  };

  return {
    nextTurn() {
      let turn: ITurn | undefined;
      let its: IWorker | undefined;
      for (const workers of [busy, free]) {
        for (const worker of workers) {
          const next = worker.runner.nextTurn();
          if (!next || (turn && next.at <= turn.at)) continue;
          turn = next;
          its = worker;
        }
      }
      if (turn && its) {
        const [worker, furthest] = [its, turn];
        return { at: turn.at, take: () => goOn(worker, furthest) };
      }
      const canStart = !isEnded && !hasFailed && started < concurrent;
      if (!canStart || free.length > 0 || output()) return undefined;
      return { at: 0, take: () => start().runner.ask() };
    },
    wantsItem: () => !hasFailed && !!taker(),
    give(input) {
      if (input.done) isEnded = true;
      const worker = taker()!;
      free = without(free, worker);
      busy.push(worker);
      worker.runner.give(input);
    },
    output,
    take() {
      const worker = ready[0]!;
      ready = without(ready, worker);
      worker.runner.take();
      worker.runner.ask();
    },
    isIdle: () => everyone().every(({ runner }) => runner.isIdle()),
    isDone: () => busy.length + free.length === 0,
    close() {
      for (const { runner } of everyone()) runner.close();
    },
    fail(error) {
      for (const { runner } of everyone()) runner.fail(error);
    },
  };
}
