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
  /** A block: the items it was given and hasn't given on. */
  inside: number;
  /** It needs no more copies: one has returned, or there can be only one. */
  hasEnough: boolean;
  /** A copy has returned, so the operator takes no more items. */
  hasReturned: boolean;
  /** No more items will come to it. */
  isEnded: boolean;
};

/**
 * One of the line's runners. It makes one call at a time of the callbacks of
 * the line's own operators. Who makes a call can't be seen from outside.
 */
type IRunner = { name: string };

const copiesOf = ({ block, busy, free }: IStation) => [
  ...(block ? [block] : []),
  ...busy,
  ...free,
];
/** The only one that can hand an item on to the next operator. */
const firstOf = ({ block, busy }: IStation) => block ?? busy[0];
/** Whether a block has an item: one it was given and hasn't given on. */
const holdsItem = ({ block }: IStation) => !!block && !isIdle(block);
const hasItems = (station: IStation) =>
  station.busy.length > 0 || holdsItem(station);
const isDone = (station: IStation) => copiesOf(station).length === 0;
/** Whether a runner is in its callback, or about to call it. */
const isCalling = (copy: ICopy) =>
  copy.state === "awaiting" || (copy.state === "ready" && copy.hasNewItem);

/**
 * The items go from operator to operator in a line, and none overtakes
 * another. An operator goes on by itself as soon as its item is taken.
 *
 * - the order `"many-per-step"`: an operator can have several items, a copy for each, but
 *   only the first one in it goes on to the next;
 * - the order `"one-per-step"`: there is one copy of each operator, with one item.
 *
 * What the copies of an operator share, such as what `take` has left, is used
 * in the order of the items, so it works as it does with one item at a time.
 *
 * The line has `concurrent` runners, and a callback of its own operators is
 * called by one of them (docs/concurrency-decisions.md has the maintainer's
 * traces these rules come from):
 *
 * - a runner makes one call at a time, so the line's own calls never exceed
 *   `concurrent`. The one that has been idle longest makes the next;
 * - a block has runners of its own. Giving it an item, and what goes on in
 *   it, is no runner's work;
 * - while a block holds an item, that is one of the line's works: the last
 *   idle runner stays with it, and makes no call;
 * - the line holds up to `concurrent` items outside its blocks, and reads no
 *   new one while an item waits in front of a block.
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
    inside: 0,
    hasEnough: order === "one-per-step",
    hasReturned: false,
    isEnded: false,
  }));
  // One that checks something in its generator throws here.
  stations.forEach(startAt);
  const entrance = stations[0]!;
  const exit = stations.at(-1)!;

  /** The runners that make no call, the one that has been idle longest first. */
  const idle = Array.from({ length: concurrent }, (_, index): IRunner => ({
    name: `${index + 1}`,
  }));
  /** The copies whose callback a runner is in. */
  const calling = new Map<ICopy, IRunner>();
  /** Who made a copy's last call, to go on with what that gave. */
  const callers = new WeakMap<ICopy, IRunner>();

  /**
   * Finds out what has changed since the last turn: a runner whose call has
   * ended is idle again, at the end of the queue, and a block with nothing
   * in work is empty, whatever it did with its items.
   */
  const settle = () => {
    for (const [copy, runner] of calling) {
      if (isCalling(copy)) continue;
      calling.delete(copy);
      idle.push(runner);
    }
    for (const station of stations) {
      if (!holdsItem(station)) station.inside = 0;
    }
  };
  /**
   * Whether a runner can begin a call at operator `index`. While a block
   * holds an item, the last idle runner stays with it, and makes no call.
   * `from` is the block the item for the call comes out of, which then has
   * one less.
   *
   * A runner that is alone stays too: it reads no item and begins nothing
   * before the block. But a block can hold an item that no call brought it,
   * as one with `batch` does at the end of the source, and one with
   * `flatMap` for each item after the first, while the item ahead still
   * needs a call. Nobody else can make that call, and the block's item
   * can't get out before it, so the lone runner makes the calls after the
   * block.
   */
  const canBegin = (index: number, from?: IStation) => {
    const kept = concurrent === 1 ? stations.slice(index) : stations;
    const stays = kept.some((station) =>
      station === from ? station.inside > 1 : holdsItem(station),
    );
    return idle.length > (stays ? 1 : 0);
  };
  /** A copy got an item, and a runner calls its callback with it. */
  const begin = (copy: ICopy, from?: ICopy) => {
    // The one that brought the item goes on with it, if it is still idle.
    const bringer = from && callers.get(from);
    const at = bringer ? idle.indexOf(bringer) : -1;
    const [runner] = idle.splice(Math.max(at, 0), 1);
    calling.set(copy, runner!);
    callers.set(copy, runner!);
  };

  const inWork = () => stations.reduce((sum, { busy }) => sum + busy.length, 0);
  /** Whether an item waits in front of a block. */
  const isHeldUp = () =>
    stations.some(
      ({ busy }, at) =>
        !!stations[at + 1]?.block &&
        busy.some((copy) => copy.state === "holding"),
    );
  const takesItem = (index: number) => {
    const { block, free } = stations[index]!;
    const before = stations[index - 1];
    // An item of the source is brought by a runner: one that is idle, and
    // needn't stay.
    const canRead = () => inWork() < concurrent && !isHeldUp() && canBegin(0);
    if (!before && !canRead()) return false;
    // Giving a block an item is nobody's work: the runner that made the
    // call for it has it. A later item that an operator gives for the same
    // one, as `flatMap` does, has no runner, and is brought by one that is
    // idle and needn't stay, as an item of the source is.
    const isBrought = !before || !!before.block || !firstOf(before)!.hasGiven;
    if (block) return wantsItem(block) && (isBrought || canBegin(index));
    if (free.length === 0) return false;
    return !before || canBegin(index, before.block && before);
  };
  /** Gives operator `index` an item, or the end. `from` is the copy it was in. */
  const giveTo = (index: number, input: IOperatorInput, from?: ICopy) => {
    const station = stations[index]!;
    if (station.block) {
      if (!input.done) station.inside++;
      return station.block.give(input);
    }
    const copy = station.free.shift()!;
    station.busy.push(copy);
    copy.give(input);
    // The end is nobody's call.
    if (!input.done) begin(copy, from);
  };
  /** Takes the item that goes on from operator `index`. */
  const takeFrom = (index: number) => {
    const station = stations[index]!;
    if (station.block) station.inside--;
    return firstOf(station)!.take();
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
    // The first operator has a copy for each item the line can hold. The
    // others can have as many items as there are runners to bring them.
    const count = before ? busy.length : inWork();
    return isWaitedFor && !canTake && count < concurrent;
  };

  /**
   * An operator that got its answer goes on with it, and gives what it then
   * has, before anything else: nobody looks for other work in between. Only
   * the first one in an operator, since none overtakes another.
   */
  const answeredTurnAt = (index: number): (() => void) | undefined => {
    const first = firstOf(stations[index]!);
    if (!first?.hasAnswer) return undefined;
    if (first.state === "ready") return () => goOn(index, first);
    const canPass = first.state === "holding" && index + 1 < stations.length;
    if (canPass && takesItem(index + 1)) {
      return () => giveTo(index + 1, nextOf(index), first);
    }
    return undefined;
  };
  const nextOf = (index: number): IOperatorInput => ({
    done: false,
    value: takeFrom(index),
  });

  /** What operator `index` can do, if anything. */
  const turnAt = (index: number): (() => void) | undefined => {
    const station = stations[index]!;
    const { block, busy, free } = station;
    const next = stations[index + 1];
    const first = firstOf(station);

    if (next && first?.state === "holding" && takesItem(index + 1)) {
      return () => giveTo(index + 1, nextOf(index), first);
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
      return () => giveTo(index, { done: true, value: undefined });
    }
    if (needsCopy(index)) return () => void startAt(station);
    return undefined;
  };

  return {
    nextTurn() {
      settle();
      for (let at = stations.length - 1; at >= 0; at--) {
        const take = answeredTurnAt(at);
        if (take) return { at, take };
      }
      for (let at = stations.length - 1; at >= 0; at--) {
        const take = turnAt(at);
        if (take) return { at, take };
      }
      return undefined;
    },
    wantsItem() {
      settle();
      return !entrance.isEnded && takesItem(0);
    },
    give(input) {
      if (input.done) entrance.isEnded = true;
      else giveTo(0, input);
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
    take: () => void takeFrom(stations.length - 1),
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
