import type { IRunOperator } from "../runner/protocol.ts";
import { createRunner, type IRunner } from "../runner/runner.ts";
import type { ICrew } from "./block.ts";

/** A runner with an item. */
type IWorker = { runner: IRunner; failure?: { error: unknown } };

/**
 * Up to `count` runners, each with its own copy of the operators and one item
 * at a time. They overtake each other, because none waits for another.
 *
 * - `order: "none"`: what is ready goes out;
 * - `order: "output"`: what is ready waits until everything before it is out,
 *   and its runner with it. So no more than `count` items are ever held.
 */
export function createPool(
  operators: IRunOperator<any>[],
  count: number,
  isOrdered: boolean,
  onReady: () => void,
): ICrew {
  /** Those with an item, in the order the items came in. */
  let busy: IWorker[] = [];
  /** Those that need one. */
  let free: IWorker[] = [];
  /** Those with something to give, in the order they were ready. */
  let ready: IWorker[] = [];
  let started = 0;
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

  /** Moves it to where it belongs after it went on. */
  const place = (worker: IWorker) => {
    const { runner, failure } = worker;
    const output = runner.output();
    if (failure || (output && !output.done)) {
      if (!ready.includes(worker)) ready.push(worker);
    } else if (output) {
      busy = busy.filter((other) => other !== worker);
      free = free.filter((other) => other !== worker);
    } else if (runner.wantsItem() && (runner.isIdle() || !isOrdered)) {
      // A block in it can want an item while it still works on others. In
      // order, nobody could then tell whose item it gives.
      busy = busy.filter((other) => other !== worker);
      if (!free.includes(worker)) free.push(worker);
    }
  };
  const goOn = (worker: IWorker) => {
    try {
      worker.runner.goOn();
    } catch (error) {
      // It waits for its time, like an item, and nothing else is begun.
      worker.failure = { error };
      hasFailed = true;
      const stays = isOrdered ? busy.slice(0, busy.indexOf(worker)) : ready;
      for (const other of [...busy, ...free]) {
        if (other === worker) other.runner.fail(error);
        else if (!stays.includes(other)) other.runner.close();
      }
      busy = [...stays, worker];
      free = [];
    }
    place(worker);
  };

  /** One can be busy with something else inside, and free again after it. */
  const taker = () => free.find(({ runner }) => runner.wantsItem());

  const output = () => {
    const worker = isOrdered ? busy[0] : ready[0];
    if (!worker || !ready.includes(worker)) return undefined;
    return worker.failure ?? { data: worker.runner.output()!.value };
  };

  return {
    nextTurn() {
      let best: IWorker | undefined;
      let furthest = -1;
      for (const worker of [...busy, ...free]) {
        if (worker.runner.furthest() <= furthest) continue;
        best = worker;
        furthest = worker.runner.furthest();
      }
      if (best) return () => goOn(best);
      const canStart = !isEnded && !hasFailed && started < count;
      if (!canStart || free.length > 0 || output()) return undefined;
      return () => start().runner.ask();
    },
    wantsItem: () => !hasFailed && !!taker(),
    give(input) {
      if (input.done) isEnded = true;
      const worker = taker()!;
      free = free.filter((other) => other !== worker);
      busy.push(worker);
      worker.runner.give(input);
    },
    output,
    take() {
      const worker = isOrdered ? busy[0]! : ready[0]!;
      ready = ready.filter((other) => other !== worker);
      worker.runner.take();
      worker.runner.ask();
    },
    isIdle: () => [...busy, ...free].every(({ runner }) => runner.isIdle()),
    isDone: () => busy.length + free.length === 0,
    close() {
      for (const { runner } of [...busy, ...free]) runner.close();
    },
    fail(error) {
      for (const { runner } of [...busy, ...free]) runner.fail(error);
    },
  };
}
