import {
  isIdle,
  isReady,
  startCopy,
  wantsItem,
  type ICopy,
} from "../runner/copy.ts";
import type { IOperatorInput, IRunOperator } from "../runner/protocol.ts";
import type { ICrew, ICrewOptions } from "./crew.ts";

/** An operator in the line. */
type IStation = {
  run: IRunOperator<any>;
  /** Copies with an item, in the order of the items. */
  busy: ICopy[];
  /** Copies that need one. */
  free: ICopy[];
  /** A block takes items while it has others, so one copy of it is enough. */
  block?: ICopy;
  /** It needs no more copies: one has returned, or there can be only one. */
  hasEnough: boolean;
  /** A copy has returned, so the operator takes no more items. */
  hasReturned: boolean;
  /** No more items will come to it. */
  isEnded: boolean;
};

const copiesOf = ({ block, busy, free }: IStation) => [
  ...(block ? [block] : []),
  ...busy,
  ...free,
];
/** The only one that can hand an item on to the next operator. */
const firstOf = ({ block, busy }: IStation) => block ?? busy[0];
const hasItems = ({ block, busy }: IStation) =>
  busy.length > 0 || (!!block && !isIdle(block));
const isDone = (station: IStation) => copiesOf(station).length === 0;

/**
 * The items go from operator to operator in a line, and none overtakes
 * another. An operator goes on by itself as soon as its item is taken.
 *
 * - the order `"many-per-step"`: an operator can have several items, a copy for each, but
 *   only the first one in it goes on to the next. Up to `concurrent` are in work;
 * - the order `"one-per-step"`: there is one copy of each operator, with one item.
 *
 * What the copies of an operator share, such as what `take` has left, is used
 * in the order of the items, so it works as it does with one item at a time.
 */
export function createLine({
  operators,
  concurrent,
  order,
  onReady,
  onEnough,
}: ICrewOptions): ICrew {
  const startAt = (station: IStation) =>
    station.busy.push(startCopy(station.run, onReady));

  const stations = operators.map((run): IStation => ({
    run,
    busy: [],
    free: [],
    hasEnough: order === "one-per-step",
    hasReturned: false,
    isEnded: false,
  }));
  // One that checks something in its generator throws here.
  stations.forEach(startAt);
  const entrance = stations[0]!;
  const exit = stations.at(-1)!;

  /** Whether one more item can be in work, at operator `index` or after it. */
  const hasRoom = (index: number) => {
    const inWork = stations.reduce((sum, { busy }) => sum + busy.length, 0);
    if (index === 0) return inWork < concurrent;
    // One that waits for the next operator to take its item doesn't count
    // then: it may have many to give, and has to get rid of them.
    const waiting = stations.filter(({ busy }) => busy[0]?.state === "holding");
    return (
      inWork - waiting.length < concurrent ||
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

  /** Drops what those before operator `index` have: nobody gets to it. */
  const closeBefore = (index: number) => {
    for (const station of stations.slice(0, index).reverse()) {
      for (const copy of copiesOf(station)) copy.close();
      station.block = undefined;
      station.busy = [];
      station.free = [];
      station.hasEnough = true;
    }
  };

  /** Lets a copy go on, and moves it to where it belongs after that. */
  const goOn = (index: number, copy: ICopy) => {
    const station = stations[index]!;
    copy.goOn();
    if (copy.state === "failed") {
      // The items after it are dropped. Those before it go on.
      const later = station.busy.splice(station.busy.indexOf(copy) + 1);
      for (const other of [...later, ...station.free]) other.close();
      station.free = [];
      station.hasEnough = true;
      closeBefore(index);
    }
    if (copy.state !== "waiting" && copy.state !== "done") return;
    station.busy = station.busy.filter((other) => other !== copy);
    if (copy.state === "waiting" && !station.hasReturned) {
      if (copy.isBlock) station.block = copy;
      else station.free.push(copy);
      return;
    }
    // It wants an item that an operator which has returned doesn't get.
    if (copy.state === "waiting") copy.close();
    if (copy === station.block) station.block = undefined;
    station.hasEnough = true;
    // After the end each copy returns in its turn, and may give what it holds.
    if (!station.isEnded && !station.hasReturned) {
      // With one item at a time the operator would have returned by now, so
      // it gets no new item: not the copies that wait for one, nor anything
      // before it. Those that have an item go on, and what they share tells
      // them whether theirs still counts.
      station.hasReturned = true;
      for (const other of station.free) other.close();
      station.free = [];
    } else if (!isDone(station)) return;
    closeBefore(index);
    const closing = onEnough?.();
    if (!closing) return;
    // It is done only after that. Then it gets here again.
    copy.finishAfter(closing);
    station.busy.push(copy);
  };

  /** Whether it needs another copy, for an item that is there for it. */
  const needsCopy = (index: number) => {
    const { busy, free, block, hasEnough, isEnded } = stations[index]!;
    if (block || hasEnough || isEnded) return false;
    const canTake = free.length > 0 || busy.some((copy) => !copy.hasBegun);
    const before = stations[index - 1];
    const isWaitedFor = !before || firstOf(before)?.state === "holding";
    return isWaitedFor && !canTake && hasRoom(index);
  };

  /** What operator `index` can do, if anything. */
  const turnAt = (index: number): (() => void) | undefined => {
    const station = stations[index]!;
    const { block, busy, free } = station;
    const next = stations[index + 1];
    const first = firstOf(station);

    if (next && first?.state === "holding" && takesItem(index + 1)) {
      return () => giveTo(next, { done: false, value: first.take() });
    }
    if (next && !next.isEnded && isDone(station)) {
      return () => void (next.isEnded = true);
    }
    // Those behind the first one only get as far as their callback.
    const canGoOn = (copy: ICopy) =>
      isReady(copy) && (copy === first || copy.hasNewItem);
    const goesOn = block && canGoOn(block) ? block : busy.find(canGoOn);
    if (goesOn) return () => goOn(index, goesOn);
    if (block?.isInsideReady) return () => block.goOnInside();
    if (station.isEnded && (free.length > 0 || wantsItem(block))) {
      return () => giveTo(station, { done: true, value: undefined });
    }
    if (needsCopy(index)) return () => void startAt(station);
    return undefined;
  };

  return {
    nextTurn() {
      for (let at = stations.length - 1; at >= 0; at--) {
        const take = turnAt(at);
        if (take) return { at, take };
      }
      return undefined;
    },
    wantsItem: () => !entrance.isEnded && takesItem(0),
    give(input) {
      if (input.done) entrance.isEnded = true;
      else giveTo(entrance, input);
    },
    output() {
      const first = firstOf(exit);
      if (first?.state === "holding") return { data: first.data };
      if (isDone(exit)) return undefined;
      const at = stations.findIndex((one) => firstOf(one)?.state === "failed");
      // An error waits until every item before it is out.
      if (at === -1 || stations.slice(at + 1).some(hasItems)) return undefined;
      return { error: firstOf(stations[at]!)!.error };
    },
    take: () => void firstOf(exit)!.take(),
    isIdle: () => !stations.some(hasItems),
    isDone: () => isDone(exit),
    close: () => closeBefore(stations.length),
    fail(error) {
      for (const station of stations.toReversed()) {
        for (const copy of copiesOf(station)) copy.fail(error);
      }
    },
  };
}
