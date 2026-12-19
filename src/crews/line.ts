import {
  close,
  fail,
  unexpectedMessage,
  type IAnyOperator,
  type IOperatorInput,
  type IOperatorResult,
  type IRunOperator,
} from "../runner/protocol.ts";
import { isPromiseLike } from "../utils/isPromiseLike.ts";
import { blockOf } from "./block.ts";
import type { ICrew, ICrewOptions } from "./crew.ts";

/** An item in an operator: the generator that has it, and what that wrote. */
type IWork = {
  op: IAnyOperator;
  /** What it wrote, or failed with. Without it, a call of it hasn't answered. */
  result?: { data: unknown } | { error: unknown };
  /** It has asked for an item: one that only starts hasn't. */
  hasBegun: boolean;
  /** It has given something for the item it has, so what it writes is more. */
  hasGiven: boolean;
};

/** What the line has at one operator. `stations[index]` is operator `index`'s. */
type IStation = {
  run: IRunOperator<any>;
  /** The items in it, in their order: awaited, or with a result that waits. */
  work: IWork[];
  /** Its generators that want an item. */
  idle: IAnyOperator[];
  /** A block has a crew of its own, which takes items while it has others. */
  crew?: ICrew;
  /** A block: the items it was given and hasn't given on. */
  inside: number;
  /** It needs no more generators: one has returned, or there can be only one. */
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
 * Something to do at an operator. A `call` is a runner's: it gives a
 * generator an item, and is over when that has answered. The rest is done
 * by whoever sees it.
 */
type ITurn = { call: () => Promise<void> } | { tidy: () => void };

const END: IOperatorInput = { done: true, value: undefined };

const countOf = ({ work, idle }: IStation) => work.length + idle.length;
const holds = ({ result }: IWork) => !!result && "data" in result;
const hasFailed = ({ result }: IWork) => !!result && "error" in result;
/** Whether it has an item: all but one that only starts. */
const hasItem = (work: IWork) => work.hasBegun || !!work.result;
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
  station.work.some(hasItem) || holdsItem(station) || hasNews(station);
/** What goes on from it next, if it is ready: only the first item in it. */
const outputOf = ({ crew, work }: IStation) => {
  if (crew) return crew.output();
  const result = work[0]?.result;
  return result && "data" in result ? result : undefined;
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
  const result = station.work[0]?.result;
  return result && "error" in result ? result : undefined;
};
const isDone = (station: IStation) => {
  if (station.isClosed) return true;
  if (station.isClosing || station.failure) return false;
  return station.crew ? station.hasReturned : countOf(station) === 0;
};

/**
 * The items go from operator to operator in a line, and none overtakes
 * another. An operator goes on by itself as soon as its item is taken.
 *
 * - the order `"many-per-step"`: an operator can have several items, a
 *   generator for each, but only the first item in it goes on to the next;
 * - the order `"one-per-step"`: each operator has one generator, with one item.
 *
 * What the generators of an operator share, such as what `take` has left, is
 * used in the order of the items, so it works as with one item at a time.
 *
 * The runners share `stations`, by the operators' indexes: what each operator
 * has in work, with the results that wait, and its generators that want an
 * item. The line has `concurrent` runners, and each is a loop that looks for
 * its work there itself, from the last operator to the first, so the work
 * furthest down goes on first (docs/concurrency-decisions.md has the
 * maintainer's traces these rules come from):
 *
 * - giving an operator an item is a call a runner makes and awaits. It makes
 *   one at a time, so the line's own calls never exceed `concurrent`;
 * - a block has runners of its own. Giving it an item, and what goes on in
 *   it, is no runner's work;
 * - while a block holds an item, that is one of the line's works: the last
 *   runner without a call stays with it, and makes none;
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
  /** An item of the source that no runner has given the first operator yet. */
  let arrived: { value: unknown } | undefined;

  // Not at once: what answers at the same time is then known too, and the
  // furthest down of it goes first.
  const schedule = () => {
    if (isScheduled || isOver) return;
    isScheduled = true;
    queueMicrotask(goOn);
  };

  const stations = operators.map((run): IStation => ({
    run,
    work: [],
    idle: [],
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

  /** The calls that haven't answered, with what tells the runner of each. */
  const awaited = new Map<IWork, () => void>();
  /** The runners with nothing to do, the one that has rested longest first. */
  const resting: (() => void)[] = [];
  const rest = () => new Promise<void>((wake) => resting.push(wake));
  /** The call is over: its runner looks for the next one. */
  const release = (work: IWork) => {
    awaited.get(work)?.();
    awaited.delete(work);
  };
  const drop = (work: IWork) => {
    void close(work.op);
    release(work);
  };

  /**
   * Calls a generator, and puts it where it belongs by what it answers. One
   * that was dropped meanwhile is nobody's: it isn't in `stations` any more.
   */
  const call = async (
    index: number,
    work: IWork,
    next: () => Promise<IOperatorResult>,
  ) => {
    const station = stations[index]!;
    const isDropped = () => isOver || !station.work.includes(work);
    let wants: "an item" | "nothing more" | undefined;
    try {
      const answer = await next();
      if (isDropped()) return;
      // Optional, for a bare `yield`.
      const message = answer.value;
      if (answer.done) wants = "nothing more";
      else if (message?.type === "READ") wants = "an item";
      else if (message?.type === "WRITE") {
        // A Promise is awaited here, so the next operator never reads one.
        const data = isPromiseLike(message.data)
          ? await message.data
          : message.data;
        if (isDropped()) return;
        work.result = { data };
      } else throw unexpectedMessage(message);
    } catch (error) {
      if (isDropped()) return;
      work.result = { error };
      void fail(work.op, error);
    }
    release(work);
    place(index, work, wants);
    schedule();
  };

  /**
   * Whether a runner can begin a call at operator `index`. While a block
   * holds an item, the last runner without a call stays with it, and makes
   * none. `from` is the block the item for the call comes out of, which then
   * has one less.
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
    return concurrent - awaited.size > (stays ? 1 : 0);
  };

  const inWork = () => stations.reduce((sum, { work }) => sum + work.length, 0);
  /** Whether an item waits in front of a block. */
  const isHeldUp = () =>
    stations.some(
      ({ work }, at) => !!stations[at + 1]?.crew && work.some(holds),
    );
  const takesItem = (index: number) => {
    const { crew, idle } = stations[index]!;
    const before = stations[index - 1];
    // An item of the source is brought by a runner: one without a call,
    // that needn't stay.
    const canRead = () => inWork() < concurrent && !isHeldUp() && canBegin(0);
    if (!before && !canRead()) return false;
    // Giving a block an item is nobody's work: the runner that made the
    // call for it has it. A later item that an operator gives for the same
    // one, as `flatMap` does, has no runner, and is brought by one without
    // a call that needn't stay, as an item of the source is.
    const isBrought = !before || !!before.crew || !before.work[0]!.hasGiven;
    if (crew) return crew.wantsItem() && (isBrought || canBegin(index));
    if (idle.length === 0) return false;
    return !before || canBegin(index, before.crew && before);
  };

  /** A runner's call: gives operator `index` an item, until it answers. */
  const give = (index: number, value: unknown) => {
    const station = stations[index]!;
    const op = station.idle.shift()!;
    const work: IWork = { op, hasBegun: true, hasGiven: false };
    station.work.push(work);
    const answered = new Promise<void>((tell) => awaited.set(work, tell));
    void call(index, work, () => op.next(value));
    return answered;
  };
  /** Giving a block an item is nobody's call: it has runners of its own. */
  const giveBlock = (index: number, value: unknown) => {
    const station = stations[index]!;
    station.inside++;
    station.crew!.give({ done: false, value });
  };
  /**
   * Tells operator `index` that no more items come, which is nobody's call.
   * It is a return(), so a `finally` block can give what it holds.
   */
  const end = (index: number) => {
    const station = stations[index]!;
    if (station.crew) return station.crew.give(END);
    const op = station.idle.shift()!;
    const work: IWork = { op, hasBegun: true, hasGiven: false };
    station.work.push(work);
    void call(index, work, () => op.return());
  };
  /** Takes the item that goes on from operator `index`, and that goes on. */
  const takeFrom = (index: number) => {
    const station = stations[index]!;
    if (station.crew) {
      const output = station.crew.output() as { data: unknown };
      station.inside--;
      station.crew.take();
      return output.data;
    }
    const work = station.work[0]!;
    const { data } = work.result as { data: unknown };
    work.result = undefined;
    work.hasGiven = true;
    void call(index, work, () => work.op.next());
    return data;
  };

  /** Starts a generator of operator `index`, up to its first message. */
  const startAt = (index: number) => {
    const station = stations[index]!;
    const op = station.run();
    const work: IWork = { op, hasBegun: false, hasGiven: false };
    station.work.push(work);
    void call(index, work, () => op.next());
  };

  /** Drops what those before operator `index` have: nobody gets to it. */
  const closeBefore = (index: number) => {
    if (index > 0) arrived = undefined;
    for (const station of stations.slice(0, index).reverse()) {
      const { work, idle } = station;
      station.work = [];
      station.idle = [];
      for (const each of work) drop(each);
      for (const op of idle) void close(op);
      station.crew?.close();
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

  /** A call has answered: puts the generator where it belongs after that. */
  const place = (
    index: number,
    work: IWork,
    wants: "an item" | "nothing more" | undefined,
  ) => {
    const station = stations[index]!;
    if (hasFailed(work)) {
      // The items after it are dropped. Those before it go on.
      const later = station.work.splice(station.work.indexOf(work) + 1);
      for (const other of later) drop(other);
      for (const op of station.idle) void close(op);
      station.idle = [];
      station.hasEnough = true;
      return closeBefore(index);
    }
    // It holds what it wrote until that is taken.
    if (!wants) return;
    station.work = station.work.filter((other) => other !== work);
    if (wants === "an item" && !station.hasReturned) {
      return void station.idle.push(work.op);
    }
    // It wants an item that an operator which has returned doesn't get.
    if (wants === "an item") void close(work.op);
    station.hasEnough = true;
    // After the end each one returns in its turn, and may give what it holds.
    if (!station.isEnded && !station.hasReturned) {
      // With one item at a time the operator would have returned by now, so
      // it gets no new item: not the generators that wait for one, nor
      // anything before it. Those that have an item go on, and what they
      // share tells them whether theirs still counts.
      station.hasReturned = true;
      for (const op of station.idle) void close(op);
      station.idle = [];
    } else if (countOf(station) > 0) return;
    finish(index);
  };

  /** Whether it needs another generator, for an item that is there for it. */
  const needsOne = (index: number) => {
    const { work, idle, crew, hasEnough, isEnded } = stations[index]!;
    if (crew || hasEnough || isEnded) return false;
    const canTake = idle.length > 0 || work.some((each) => !each.hasBegun);
    const before = stations[index - 1];
    const isWaitedFor = !before || hasOutput(before);
    // The first operator has one for each item the line can hold. The
    // others can have as many items as there are runners to bring them.
    const count = before ? work.length : inWork();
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
  const turnAt = (index: number): ITurn | undefined => {
    const station = stations[index]!;
    const { crew, idle } = station;
    const next = stations[index + 1];

    if (next && hasOutput(station) && takesItem(index + 1)) {
      return next.crew
        ? { tidy: () => giveBlock(index + 1, takeFrom(index)) }
        : { call: () => give(index + 1, takeFrom(index)) };
    }
    if (next && !next.isEnded && isDone(station)) {
      return { tidy: () => void (next.isEnded = true) };
    }
    if (crew && !station.isClosed && !station.hasReturned) {
      if (crew.isDone()) {
        return {
          tidy() {
            station.hasReturned = true;
            finish(index);
          },
        };
      }
      const failure = station.failure ? undefined : failureOf(station);
      if (failure) {
        return {
          tidy() {
            station.failure = failure;
            // The items it gave before go on. Nobody gets to what is before it.
            closeBefore(index);
          },
        };
      }
      if (station.isEnded && crew.wantsItem())
        return { tidy: () => end(index) };
    }
    if (station.isEnded && idle.length > 0) return { tidy: () => end(index) };
    if (needsOne(index)) return { tidy: () => startAt(index) };
    return undefined;
  };

  /** The source's item is the work furthest up: a runner gives it on. */
  const turnAtSource = (): ITurn | undefined => {
    if (!arrived || !takesItem(0)) return undefined;
    const { value } = arrived;
    return {
      call() {
        arrived = undefined;
        return give(0, value);
      },
    };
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
    return turnAtSource();
  };
  /**
   * Does what needs no runner, the furthest down first, up to a call that
   * one has to make. Gives that call, if there is one.
   */
  const tidy = () => {
    for (;;) {
      const turn = nextTurn();
      if (!turn || "call" in turn) return turn;
      turn.tidy();
    }
  };
  /**
   * Something has changed: tidies up, wakes a runner if there is a call to
   * make, and tells whoever has the line.
   */
  function goOn() {
    isScheduled = false;
    if (isOver) return;
    if (tidy()) resting.shift()?.();
    onReady();
  }

  /**
   * A runner: it looks for the call furthest down that it can make, makes
   * it, and waits for its answer. With none to make, it rests until there
   * is one.
   */
  const run = async () => {
    for (;;) {
      if (isOver) return;
      const turn = tidy();
      if (!turn) {
        await rest();
        continue;
      }
      const answered = turn.call();
      // What is left is for the others.
      goOn();
      await answered;
    }
  };
  /** Nothing in it goes on: the runners leave. */
  const stop = () => {
    isOver = true;
    for (const tell of awaited.values()) tell();
    awaited.clear();
    for (const wake of resting.splice(0)) wake();
  };

  return {
    begin() {
      isBegun = true;
      stations.forEach(({ crew }, index) =>
        crew ? crew.begin() : startAt(index),
      );
      for (let runner = 0; runner < concurrent; runner++) void run();
    },
    wantsItem: () =>
      isBegun && !isOver && !arrived && !entrance.isEnded && takesItem(0),
    give(input) {
      if (input.done) entrance.isEnded = true;
      else if (entrance.crew) giveBlock(0, input.value);
      else arrived = { value: input.value };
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
    isIdle: () => !arrived && !stations.some(hasItems) && !isEnding(),
    hasFailed: () =>
      stations.some(
        (station) =>
          !!station.failure ||
          station.work.some(hasFailed) ||
          !!station.crew?.hasFailed(),
      ),
    isDone: () => isBegun && isDone(exit),
    close() {
      closeBefore(stations.length);
      stop();
    },
    fail(error) {
      for (const station of stations.toReversed()) {
        for (const { op } of station.work) void fail(op, error);
        for (const op of station.idle) void fail(op, error);
        station.crew?.fail(error);
      }
      stop();
    },
  };
}
