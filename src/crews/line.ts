import { startCopy, type ICopy } from "../runner/copy.ts";
import type { IOperatorInput, IRunOperator } from "../runner/protocol.ts";
import { blockOf } from "./block.ts";
import type { ICrew, ICrewOptions } from "./crew.ts";

/** An operator in the line, with what it has of the items. */
type IStation = {
  run: IRunOperator<any>;
  /** Copies with an item, in the order of the items. */
  busy: ICopy[];
  /** Copies that want one. */
  free: ICopy[];
  /** A block has a crew of its own, which takes items while it has others. */
  crew?: ICrew;
  /** A block: the items it was given and hasn't given on. */
  inside: number;
  /** It needs no more copies: one has returned, or there can be only one. */
  hasEnough: boolean;
  /** It has returned by itself, so it takes no more items. */
  hasReturned: boolean;
  /** No more items will come to it. */
  isEnded: boolean;
  /** It has returned, but isn't done before what `onEnough` gave is. */
  isClosing: boolean;
  /** It was closed, because nobody gets to what it has. */
  isClosed: boolean;
  /** The error of its block, or of what `onEnough` gave. */
  failure?: { error: unknown };
};

/**
 * One of the line's runners. It makes one call at a time of the line's own
 * operators, and `calling` has who is in which. Who makes a call can't be
 * seen from outside.
 */
type IRunner = { name: string };

const END: IOperatorInput = { done: true, value: undefined };

const copiesOf = ({ busy, free }: IStation) => [...busy, ...free];
/** The only copy that can hand an item on to the next operator. */
const firstOf = ({ busy }: IStation): ICopy | undefined => busy[0];
/** Whether a copy has an item: all but one that only starts. */
const hasItem = (copy: ICopy) => copy.hasBegun || copy.state !== "running";
/** Whether a block has an item: one it was given and hasn't given on. */
const holdsItem = ({ crew }: IStation) => !!crew && !crew.isIdle();
/**
 * Whether its block has returned and the line hasn't acted on that yet. A
 * crew tells the one it is in a moment later, and until then an error from
 * before the block may be one that nobody gets to.
 */
const hasNews = ({ crew, isClosed, hasReturned }: IStation) =>
  !!crew && !isClosed && !hasReturned && crew.isDone();
const hasItems = (station: IStation) =>
  station.busy.some(hasItem) || holdsItem(station) || hasNews(station);
/** What goes on from it next, if it is ready. Only a block gives an error. */
const outputOf = (station: IStation) => {
  if (station.crew) return station.crew.output();
  const first = firstOf(station);
  return first?.state === "holding" ? { data: first.data } : undefined;
};
const hasOutput = (station: IStation) => {
  const output = outputOf(station);
  return !!output && "data" in output;
};
/** Its error, once every item before that in it has gone on. */
const failureOf = (station: IStation) => {
  if (station.isClosed) return undefined;
  if (station.failure) return station.failure;
  const output = outputOf(station);
  if (output && "error" in output) return output;
  const first = firstOf(station);
  return first?.state === "failed" ? { error: first.error } : undefined;
};
const isDone = (station: IStation) => {
  if (station.isClosed) return true;
  if (station.isClosing || station.failure) return false;
  return station.crew ? station.hasReturned : copiesOf(station).length === 0;
};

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
 * `stations` is what the runners share: each operator's copies, with what
 * they hold and who is in a call of which. A runner looks for work in it from
 * the last operator to the first, so the work furthest down goes on first.
 *
 * The line has `concurrent` runners, and giving an operator an item is a call
 * one of them makes and awaits (docs/concurrency-decisions.md has the
 * maintainer's traces these rules come from):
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
  let isScheduled = false;
  let isBegun = false;
  /** It was closed or has failed as a whole, so nothing in it goes on. */
  let isOver = false;

  // Not at once: what answers at the same time is then known too, and the
  // furthest down of it goes first.
  const schedule = () => {
    if (isScheduled || isOver) return;
    isScheduled = true;
    queueMicrotask(goOn);
  };

  const stations = operators.map((run): IStation => ({
    run,
    busy: [],
    free: [],
    crew: blockOf(run)?.(schedule),
    inside: 0,
    hasEnough: order === "one-per-step",
    hasReturned: false,
    isEnded: false,
    isClosing: false,
    isClosed: false,
  }));
  const entrance = stations[0]!;
  const exit = stations.at(-1)!;

  /** The runners that make no call, the one that has been idle longest first. */
  const idle = Array.from({ length: concurrent }, (_, index): IRunner => ({
    name: `${index + 1}`,
  }));
  /** The copies a runner is in a call of. */
  const calling = new Map<ICopy, IRunner>();
  /** Who made a copy's last call, to go on with what that gave. */
  const callers = new WeakMap<ICopy, IRunner>();

  /** A copy got an item, and a runner calls it with that. */
  const begin = (copy: ICopy, from?: ICopy) => {
    // The one that brought the item goes on with it, if it is still idle.
    const bringer = from && callers.get(from);
    const at = bringer ? idle.indexOf(bringer) : -1;
    const [runner] = idle.splice(Math.max(at, 0), 1);
    calling.set(copy, runner!);
    callers.set(copy, runner!);
  };
  /** A copy's call is over: its runner is idle again, last in the queue. */
  const release = (copy: ICopy) => {
    const runner = calling.get(copy);
    if (!runner) return;
    calling.delete(copy);
    idle.push(runner);
  };
  const drop = (copy: ICopy) => {
    copy.close();
    release(copy);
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

  const inWork = () => stations.reduce((sum, { busy }) => sum + busy.length, 0);
  /** Whether an item waits in front of a block. */
  const isHeldUp = () =>
    stations.some(
      ({ busy }, at) =>
        !!stations[at + 1]?.crew &&
        busy.some((copy) => copy.state === "holding"),
    );
  const takesItem = (index: number) => {
    const { crew, free } = stations[index]!;
    const before = stations[index - 1];
    // An item of the source is brought by a runner: one that is idle, and
    // needn't stay.
    const canRead = () => inWork() < concurrent && !isHeldUp() && canBegin(0);
    if (!before && !canRead()) return false;
    // Giving a block an item is nobody's work: the runner that made the
    // call for it has it. A later item that an operator gives for the same
    // one, as `flatMap` does, has no runner, and is brought by one that is
    // idle and needn't stay, as an item of the source is.
    const isBrought = !before || !!before.crew || !firstOf(before)!.hasGiven;
    if (crew) return crew.wantsItem() && (isBrought || canBegin(index));
    if (free.length === 0) return false;
    return !before || canBegin(index, before.crew && before);
  };
  /** Gives operator `index` an item, or the end. `from` is the copy it was in. */
  const giveTo = (index: number, input: IOperatorInput, from?: ICopy) => {
    const station = stations[index]!;
    if (station.crew) {
      if (!input.done) station.inside++;
      return station.crew.give(input);
    }
    const copy = station.free.shift()!;
    station.busy.push(copy);
    // The end is nobody's call.
    if (!input.done) begin(copy, from);
    copy.give(input);
  };
  /** Takes the item that goes on from operator `index`. */
  const takeFrom = (index: number) => {
    const station = stations[index]!;
    if (!station.crew) return firstOf(station)!.take();
    const output = station.crew.output() as { data: unknown };
    station.inside--;
    station.crew.take();
    return output.data;
  };

  const startAt = (index: number) => {
    const station = stations[index]!;
    station.busy.push(startCopy(station.run, (copy) => answered(index, copy)));
  };

  /** Drops what those before operator `index` have: nobody gets to it. */
  const closeBefore = (index: number) => {
    for (const station of stations.slice(0, index).reverse()) {
      for (const copy of copiesOf(station)) drop(copy);
      station.crew?.close();
      station.busy = [];
      station.free = [];
      station.hasEnough = true;
      station.isClosed = true;
    }
  };
  /** Operator `index` has returned, so no more items are needed. */
  const finish = (index: number) => {
    const station = stations[index]!;
    closeBefore(index);
    const closing = onEnough?.();
    if (!closing) return;
    // It is done only after that.
    station.isClosing = true;
    closing
      .then(
        () => void (station.isClosing = false),
        (error: unknown) => void (station.failure = { error }),
      )
      .then(schedule);
  };

  /** A call of a copy has answered: moves it to where it belongs after that. */
  const answered = (index: number, copy: ICopy) => {
    release(copy);
    place(index, copy);
    schedule();
  };
  const place = (index: number, copy: ICopy) => {
    const station = stations[index]!;
    if (copy.state === "failed") {
      // The items after it are dropped. Those before it go on.
      const later = station.busy.splice(station.busy.indexOf(copy) + 1);
      for (const other of [...later, ...station.free]) drop(other);
      station.free = [];
      station.hasEnough = true;
      return closeBefore(index);
    }
    if (copy.state !== "free" && copy.state !== "done") return;
    station.busy = station.busy.filter((other) => other !== copy);
    if (copy.state === "free" && !station.hasReturned) {
      return void station.free.push(copy);
    }
    // It wants an item that an operator which has returned doesn't get.
    if (copy.state === "free") drop(copy);
    station.hasEnough = true;
    // After the end each copy returns in its turn, and may give what it holds.
    if (!station.isEnded && !station.hasReturned) {
      // With one item at a time the operator would have returned by now, so
      // it gets no new item: not the copies that wait for one, nor anything
      // before it. Those that have an item go on, and what they share tells
      // them whether theirs still counts.
      station.hasReturned = true;
      for (const other of station.free) drop(other);
      station.free = [];
    } else if (copiesOf(station).length > 0) return;
    finish(index);
  };

  /** Whether it needs another copy, for an item that is there for it. */
  const needsCopy = (index: number) => {
    const { busy, free, crew, hasEnough, isEnded } = stations[index]!;
    if (crew || hasEnough || isEnded) return false;
    const canTake = free.length > 0 || busy.some((copy) => !copy.hasBegun);
    const before = stations[index - 1];
    const isWaitedFor = !before || hasOutput(before);
    // The first operator has a copy for each item the line can hold. The
    // others can have as many items as there are runners to bring them.
    const count = before ? busy.length : inWork();
    return isWaitedFor && !canTake && count < concurrent;
  };

  /**
   * Whether an operator has returned and the last one hasn't yet: the end is
   * on its way through the line, and it is done once that is there.
   */
  const isEnding = () =>
    isBegun &&
    !isDone(exit) &&
    stations.some((station) => station.hasReturned || isDone(station));

  /** What can be done at operator `index` now, if anything. */
  const turnAt = (index: number): (() => void) | undefined => {
    const station = stations[index]!;
    const { crew, free } = station;
    const next = stations[index + 1];

    if (next && hasOutput(station) && takesItem(index + 1)) {
      const from = firstOf(station);
      return () =>
        giveTo(index + 1, { done: false, value: takeFrom(index) }, from);
    }
    if (next && !next.isEnded && isDone(station)) {
      return () => void (next.isEnded = true);
    }
    if (crew && !station.isClosed && !station.hasReturned) {
      if (crew.isDone()) {
        return () => {
          station.hasReturned = true;
          finish(index);
        };
      }
      const failure = station.failure ? undefined : failureOf(station);
      if (failure) {
        return () => {
          station.failure = failure;
          // The items it gave before go on. Nobody gets to what is before it.
          closeBefore(index);
        };
      }
      if (station.isEnded && crew.wantsItem()) return () => giveTo(index, END);
    }
    if (station.isEnded && free.length > 0) return () => giveTo(index, END);
    if (needsCopy(index)) return () => startAt(index);
    return undefined;
  };

  /** What to do next: what the operator furthest down can do. */
  const nextTurn = () => {
    // A block with nothing in work is empty, whatever it did with its items.
    for (const station of stations) {
      if (!holdsItem(station)) station.inside = 0;
    }
    for (let at = stations.length - 1; at >= 0; at--) {
      const turn = turnAt(at);
      if (turn) return turn;
    }
    return undefined;
  };
  /** Does all that can be done now, and tells whoever has the line. */
  function goOn() {
    isScheduled = false;
    if (isOver) return;
    for (let turn = nextTurn(); turn; turn = nextTurn()) turn();
    onReady();
  }

  return {
    begin() {
      isBegun = true;
      stations.forEach(({ crew }, index) =>
        crew ? crew.begin() : startAt(index),
      );
    },
    wantsItem: () => isBegun && !isOver && !entrance.isEnded && takesItem(0),
    give(input) {
      if (input.done) entrance.isEnded = true;
      else giveTo(0, input);
      schedule();
    },
    output() {
      const output = outputOf(exit);
      if (output && "data" in output) return output;
      if (isDone(exit)) return undefined;
      const at = stations.findIndex(failureOf);
      // An error waits until every item before it is out.
      if (at === -1 || stations.slice(at + 1).some(hasItems)) return undefined;
      return failureOf(stations[at]!);
    },
    take() {
      takeFrom(stations.length - 1);
      schedule();
    },
    // One that is ending has no item, but may be done in a moment: an
    // error from before it may then be one that nobody gets to.
    isIdle: () => !stations.some(hasItems) && !isEnding(),
    hasFailed: () =>
      stations.some(
        (station) =>
          !!station.failure ||
          station.busy.some((copy) => copy.state === "failed") ||
          !!station.crew?.hasFailed(),
      ),
    isDone: () => isBegun && isDone(exit),
    close() {
      isOver = true;
      closeBefore(stations.length);
    },
    fail(error) {
      isOver = true;
      for (const station of stations.toReversed()) {
        for (const copy of copiesOf(station)) copy.fail(error);
        station.crew?.fail(error);
      }
    },
  };
}
