import type { ICrew, ICrewOptions } from "./crew.ts";
import { createLine } from "./line.ts";
import { createStations, startGenerators, type IStation } from "./stations.ts";

/**
 * Several runners, up to `concurrent`, each with its own copy of the operators and
 * one item at a time. None waits for another, so they overtake each other, and
 * what is ready goes out: the order `"unordered"`.
 *
 * Each runner is a line of its own with one runner, which goes on by itself.
 * The pool only looks at what they have when it is asked.
 */
export function createPool({
  stations,
  concurrent,
  onReady,
}: ICrewOptions): ICrew {
  /** Every runner that hasn't returned. */
  let workers: ICrew[] = [];
  /** Those with something to give, in the order they were ready. */
  let ready: ICrew[] = [];
  /** Those that haven't asked for their first item yet. */
  let starting: ICrew[] = [];
  let started = 0;
  let isBegun = false;
  /** No more items come, or are needed. */
  let isEnded = false;
  let hasFailed = false;

  /** A runner over `own`, whose generators are started. */
  const create = (own: IStation[]) => {
    const worker = createLine({
      stations: own,
      concurrent: 1,
      order: "one-per-step",
      onReady,
    });
    workers.push(worker);
    starting.push(worker);
    started++;
    return worker;
  };

  /** One that takes an item now. */
  const taker = () => workers.find((worker) => worker.wantsItem());
  const leave = (leaving: (worker: ICrew) => boolean) => {
    workers = workers.filter((worker) => !leaving(worker));
  };

  /** Finds out what a runner has since the pool last looked. */
  const place = (worker: ICrew) => {
    if (worker.hasFailed() && !hasFailed) {
      // Its error goes out after what is ready, and nothing else is begun.
      hasFailed = true;
      const stays = (other: ICrew) => other === worker || ready.includes(other);
      for (const other of workers) if (!stays(other)) other.close();
      leave((other) => !stays(other));
    }
    if (worker.output() && !ready.includes(worker)) ready.push(worker);
    if (worker.hasFailed() || !worker.isDone()) return;
    leave((other) => other === worker);
    // An operator in it has returned by itself, so it needs no new item.
    // The runners that have one go on.
    if (isEnded) return;
    isEnded = true;
    const spare = workers.filter(
      (other) => other.wantsItem() && !ready.includes(other),
    );
    for (const other of spare) other.close();
    leave((other) => spare.includes(other));
  };
  /**
   * Looks at every runner, and starts another when all of them are busy with
   * an item and nothing waits to go out.
   */
  const settle = () => {
    if (!isBegun) return;
    for (const worker of [...workers]) {
      if (workers.includes(worker)) place(worker);
    }
    starting = starting.filter(
      (worker) => workers.includes(worker) && !worker.wantsItem(),
    );
    const canStart = !isEnded && !hasFailed && started < concurrent;
    if (canStart && starting.length === 0 && !taker() && !ready[0]) {
      void another();
    }
  };
  /**
   * Each runner after the first has its own generators, which it starts as
   * the pipeline started the first one's.
   */
  const another = async () => {
    const own = createStations(stations.map(({ run }) => run));
    const worker = create(own);
    await startGenerators(own, () => !workers.includes(worker));
    if (workers.includes(worker)) await worker.start();
  };

  return {
    // The first runner has the stations given, with the generators the
    // pipeline started. The others start as they are needed.
    async start() {
      isBegun = true;
      await create(stations).start();
    },
    wantsItem() {
      settle();
      return !hasFailed && !!taker();
    },
    give(input) {
      if (input.done) isEnded = true;
      taker()!.give(input);
    },
    output() {
      settle();
      return ready[0]?.output();
    },
    take: () => ready.shift()!.take(),
    hasFailed() {
      settle();
      return hasFailed;
    },
    isDone() {
      settle();
      return isBegun && workers.length === 0;
    },
    close() {
      for (const worker of workers) worker.close();
      workers = [];
      ready = [];
    },
    fail(error) {
      for (const worker of workers) worker.fail(error);
      workers = [];
      ready = [];
    },
  };
}
