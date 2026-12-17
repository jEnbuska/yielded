import { isIdle, startCopy, wantsItem, type ICopy } from "../runner/copy.ts";
import type { IOperatorInput, IRunOperator } from "../runner/protocol.ts";
import type { ICrew } from "./block.ts";

/** An operator in the line. */
type IStation = {
  run: IRunOperator<any>;
  /** Copies with an item, in the order of the items. */
  busy: ICopy[];
  /** Copies that need one. */
  free: ICopy[];
  /** A block takes items while it has others, so one copy of it is enough. */
  block?: ICopy;
  /** A copy has returned, so there is no point in starting another. */
  hasEnough: boolean;
  /** No more items will come to it. */
  isEnded: boolean;
};

const end: IOperatorInput = { done: true, value: undefined };

/**
 * The items go from operator to operator in a line, and none overtakes
 * another. An operator goes on by itself as soon as its item is taken.
 *
 * - `order: "steps"`: an operator can have several items, a copy for each, but
 *   only the first one in it goes on to the next. Up to `count` are in work;
 * - `order: "one-per-step"`: `isSingle`, there is one copy of each operator,
 *   with one item.
 *
 * What the copies of an operator share, such as what `take` has left, is used
 * in the order of the items, so it works as it does with one item at a time.
 */
export function createLine(
  operators: IRunOperator<any>[],
  count: number,
  isSingle: boolean,
  onReady: () => void,
): ICrew {
  const start = (station: IStation) =>
    station.busy.push(startCopy(station.run, onReady));
  const stations = operators.map((run): IStation => {
    const station: IStation = {
      run,
      busy: [],
      free: [],
      hasEnough: isSingle,
      isEnded: false,
    };
    // One that checks something in its generator throws here.
    start(station);
    return station;
  });
  const last = stations.at(-1)!;

  /** The only one in a station that can go on to the next. */
  const firstOf = ({ block, busy }: IStation) => block ?? busy[0];
  const isDone = ({ block, busy, free }: IStation) =>
    !block && busy.length + free.length === 0;

  const hasRoom = (index: number) => {
    const inWork = stations.flatMap(({ busy }) => busy);
    if (index === 0) return inWork.length < count;
    // One that only waits for the next operator to take its item doesn't
    // count then. It may have many to give, and has to get rid of them.
    const isWaiting = (copy: ICopy) =>
      copy.state === "holding" && stations.some(({ busy }) => busy[0] === copy);
    return (
      inWork.filter((copy) => !isWaiting(copy)).length < count ||
      stations.slice(index).every(({ busy }) => busy.length === 0)
    );
  };
  const takesItem = (index: number) => {
    const { block, free } = stations[index]!;
    return block ? wantsItem(block) : free.length > 0 && hasRoom(index);
  };
  const giveTo = (station: IStation, input: IOperatorInput) => {
    if (station.block) return station.block.give(input);
    const copy = station.free.shift()!;
    station.busy.push(copy);
    copy.give(input);
  };

  const closeCopies = (station: IStation) => {
    const { block, busy, free } = station;
    for (const copy of [...free, ...busy, ...(block ? [block] : [])].reverse())
      copy.close();
    station.block = undefined;
    station.busy = [];
    station.free = [];
    station.hasEnough = true;
  };
  /** Drops the items before that one: nobody gets to them. */
  const closeBefore = (index: number) =>
    stations.slice(0, index).reverse().forEach(closeCopies);

  /** Lets a copy go on, and puts it where it belongs after that. */
  const goOn = (index: number, copy: ICopy) => {
    const station = stations[index]!;
    copy.goOn();
    if (copy === station.block) {
      if (copy.state === "done") station.block = undefined;
    } else if (copy.state === "waiting" || copy.state === "done") {
      station.busy = station.busy.filter((other) => other !== copy);
      if (copy.state === "waiting" && copy.isBlock) station.block = copy;
      else if (copy.state === "waiting") station.free.push(copy);
    }
    if (copy.state === "done") {
      station.hasEnough = true;
      if (isDone(station)) closeBefore(index);
    }
    if (copy.state === "failed") {
      // The items after it are dropped, and those before it go on.
      const { busy, free } = station;
      const later = busy.splice(busy.indexOf(copy) + 1);
      for (const other of [...later, ...free]) other.close();
      station.free = [];
      station.hasEnough = true;
      closeBefore(index);
    }
  };

  /** What can be done at operator `index`, if anything. */
  const turnAt = (index: number): (() => void) | undefined => {
    const station = stations[index]!;
    const { block, busy, free } = station;
    const next = stations[index + 1];
    const first = firstOf(station);

    // Hand on an item, or the end.
    if (first?.state === "holding" && next && takesItem(index + 1)) {
      return () => giveTo(next, { done: false, value: first.take() });
    }
    if (isDone(station) && next && !next.isEnded) {
      return () => void (next.isEnded = true);
    }
    // Go on with an answer, if it's the first, or with a new item.
    const ready = [...(block ? [block] : []), ...busy].find(
      (copy) =>
        (copy.state === "ready" || copy.state === "paused") &&
        (copy === first || copy.hasNewItem),
    );
    if (ready) return () => goOn(index, ready);
    if (block?.isInsideReady) return () => block.goOnInside();
    if (station.isEnded && (free.length > 0 || wantsItem(block))) {
      return () => giveTo(station, end);
    }
    // Another copy, for an item that is there for it.
    const isWaitedFor =
      index === 0 || firstOf(stations[index - 1]!)?.state === "holding";
    const canStart =
      !block && !station.hasEnough && !station.isEnded && free.length === 0;
    const hasNew = busy.some((copy) => !copy.hasBegun);
    if (canStart && isWaitedFor && !hasNew && hasRoom(index)) {
      return () => start(station);
    }
    return undefined;
  };

  return {
    nextTurn() {
      for (let index = stations.length - 1; index >= 0; index--) {
        const turn = turnAt(index);
        if (turn) return turn;
      }
      return undefined;
    },
    wantsItem: () => !stations[0]!.isEnded && takesItem(0),
    give(input) {
      if (input.done) stations[0]!.isEnded = true;
      else giveTo(stations[0]!, input);
    },
    output() {
      const first = firstOf(last);
      if (first?.state === "holding") return { data: first.data };
      const failedAt = stations.findIndex(
        (station) => firstOf(station)?.state === "failed",
      );
      if (failedAt === -1 || isDone(last)) return undefined;
      // It waits until every item before it is out.
      const isOut = stations
        .slice(failedAt + 1)
        .every(({ block, busy }) => !busy.length && (!block || isIdle(block)));
      return isOut ? { error: firstOf(stations[failedAt]!)!.error } : undefined;
    },
    take: () => void firstOf(last)!.take(),
    isIdle: () =>
      stations.every(
        ({ block, busy }) => !busy.length && (!block || isIdle(block)),
      ),
    isDone: () => isDone(last),
    close: () => closeBefore(stations.length),
    fail(error) {
      for (const { block, busy, free } of stations.toReversed()) {
        for (const copy of [...busy, ...free]) copy.fail(error);
        block?.fail(error);
      }
    },
  };
}
