// What happens in a line: the items go from operator to operator, and none
// overtakes another. Each function here works on an `ILine`, which is data.
//
// The runners share `line.stations`, by the operators' indexes: what each
// operator has in work, with the results that wait, and its generators that
// want an item. A runner is a loop that looks for its work there itself, from
// the last operator to the first, so the work furthest down goes on first:
//
// - giving an operator an item is a call a runner makes and awaits. It makes
//   one at a time, so the line's calls never exceed `line.concurrent`;
// - the line holds up to `line.concurrent` items;
// - an operator can have `line.copies` items, a generator for each, but only
//   the first item in it goes on to the next operator.
//
// What the generators of an operator share, such as what `take` has left, is
// used in the order of the items, so it works as with one item at a time.
import { isPromiseLike } from "../utils/isPromiseLike.ts";
import {
  close,
  fail,
  ignoreWritten,
  unexpectedMessage,
  type IYieldedHandleNext,
  type IYieldedOperator,
} from "./protocol.ts";
import { closeSource } from "./source.ts";
import { failGenerators, type ILine, type IStation } from "./state.ts";

type IResult = { data: unknown } | { error: unknown };

/**
 * Something to do at an operator. A `call` is a runner's: it gives a
 * generator an item, and is over when that has answered. The rest is done
 * by whoever sees it.
 */
type ITurn = { call: () => Promise<void> } | { tidy: () => void };

const countOf = ({ work, idle }: IStation) => work.length + idle.length;
/**
 * What a generator wrote, or failed with, until that is taken. One with an
 * item and no result is in a call that hasn't answered.
 */
const results = new WeakMap<IYieldedOperator<any>, IResult>();
const resultOf = (op?: IYieldedOperator<any>) => op && results.get(op);
const hasFailed = (op: IYieldedOperator<any>) =>
  "error" in (resultOf(op) ?? {});
const hasItems = (station: IStation) => station.work.length > 0;
/** What goes on from it next, if it is ready: only the first item in it. */
const outputOf = ({ work }: IStation) => {
  const result = resultOf(work[0]);
  return result && "data" in result ? result : undefined;
};
const hasOutput = (station: IStation) => !!outputOf(station);
/** Its error, once every item before that in it has gone on. */
const failureOf = (station: IStation) => {
  if (station.isClosed) return undefined;
  if (station.failure) return station.failure;
  const result = resultOf(station.work[0]);
  return result && "error" in result ? result : undefined;
};
/** Whether it still wants its generators started: none has returned or failed. */
const isStarting = (station: IStation) =>
  !station.hasReturned && !station.isClosed && !station.work.some(hasFailed);
const isDone = (station: IStation) => {
  if (station.isClosed) return true;
  if (station.isClosing || station.failure) return false;
  return countOf(station) === 0;
};

/** Something in it has changed: the pipeline's loop looks at it again. */
const changed = (line: ILine) => {
  if (!line.isOver) line.pipeline.changed.resolve();
};
/** Resolves when no call of it is left. */
const quiet = (line: ILine) => {
  line.quiet = Promise.withResolvers();
  return line.quiet.promise;
};
const rest = (line: ILine) => {
  const rested = Promise.withResolvers<void>();
  line.resting.push(rested);
  return rested.promise;
};
/**
 * There is a call to make: the runner that has rested longest makes it,
 * or a new one, up to `concurrent`. So a line that never has an item, as
 * with an empty source or after a `take(0)`, never has a runner either.
 */
const wake = (line: ILine) => {
  const rested = line.resting.shift();
  if (rested) return rested.resolve();
  if (line.runners === line.concurrent) return;
  line.runners++;
  void runner(line);
};
/** The call is over: its runner looks for the next one. */
const release = (line: ILine, op: IYieldedOperator<any>) => {
  line.awaited.get(op)?.resolve();
  line.awaited.delete(op);
};

/**
 * Calls a generator, and puts it where it belongs by what it answers. One
 * that was dropped meanwhile is nobody's: it isn't in `stations` any more.
 */
async function call(
  line: ILine,
  index: number,
  op: IYieldedOperator<any>,
  next: () => Promise<IteratorResult<IYieldedHandleNext<unknown>, void>>,
) {
  const station = line.stations[index]!;
  const isDropped = () => line.isOver || !station.work.includes(op);
  let wants: "an item" | "nothing more" | undefined;
  line.calls++;
  try {
    const answer = await next();
    if (isDropped()) return ignoreWritten(answer);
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
      results.set(op, { data });
    } else throw unexpectedMessage(message);
  } catch (error) {
    if (isDropped()) return;
    results.set(op, { error });
    void fail(op, error);
  } finally {
    // Also for a generator that was dropped meanwhile: its callback ran
    // until now, so its runner was busy with it, and the line's
    // callbacks never exceed `concurrent`.
    release(line, op);
    if (--line.calls === 0) line.quiet?.resolve();
    changed(line);
  }
  place(line, index, op, wants);
}

/** Whether a runner is without a call, so one can be begun. */
const canBegin = (line: ILine) => line.concurrent > line.awaited.size;
const inWork = (line: ILine) =>
  line.stations.reduce((sum, { work }) => sum + work.length, 0);
const takesItem = (line: ILine, index: number) => {
  if (line.stations[index]!.idle.length === 0 || !canBegin(line)) return false;
  // An item of the source is one more for the line to hold.
  return index > 0 || inWork(line) < line.concurrent;
};

/** A runner's call: gives operator `index` an item, until it answers. */
const give = (line: ILine, index: number, value: unknown) => {
  const station = line.stations[index]!;
  const op = station.idle.shift()!;
  station.work.push(op);
  const answered = Promise.withResolvers<void>();
  line.awaited.set(op, answered);
  void call(line, index, op, () => op.next(value));
  return answered.promise;
};
/**
 * Tells operator `index` that no more items come, which is nobody's call.
 * It is a return(), so a `finally` block can give what it holds.
 */
const end = (line: ILine, index: number) => {
  const station = line.stations[index]!;
  const op = station.idle.shift()!;
  station.work.push(op);
  void call(line, index, op, () => op.return());
};
/** Takes the item that goes on from operator `index`, and that goes on. */
const takeFrom = (line: ILine, index: number) => {
  const station = line.stations[index]!;
  const op = station.work[0]!;
  const { data } = results.get(op) as { data: unknown };
  results.delete(op);
  void call(line, index, op, () => op.next());
  return data;
};

/** Drops what those before operator `index` have: nobody gets to it. */
const closeBefore = (line: ILine, index: number) => {
  if (index > 0) line.arrived = undefined;
  for (const station of line.stations.slice(0, index).reverse()) {
    const { work, idle } = station;
    station.work = [];
    station.idle = [];
    for (const op of [...work, ...idle]) void close(op);
    station.isClosed = true;
  }
};
/** Operator `index` has returned, so no more items are needed. */
const finish = (line: ILine, index: number) => {
  const station = line.stations[index]!;
  closeBefore(line, index);
  // At once, before any later callback runs.
  const closing = line.closesSource ? closeSource(line.pipeline) : undefined;
  if (!closing) return;
  // It is done only after that.
  station.isClosing = true;
  line.calls++;
  closing
    .then(
      () => void (station.isClosing = false),
      (error: unknown) => void (station.failure = { error }),
    )
    .then(() => {
      if (--line.calls === 0) line.quiet?.resolve();
      changed(line);
    });
};

/** A call has answered: puts the generator where it belongs after that. */
const place = (
  line: ILine,
  index: number,
  op: IYieldedOperator<any>,
  wants: "an item" | "nothing more" | undefined,
) => {
  const station = line.stations[index]!;
  if (hasFailed(op)) {
    // The items after it are dropped. Those before it go on.
    const later = station.work.splice(station.work.indexOf(op) + 1);
    for (const other of [...later, ...station.idle]) void close(other);
    station.idle = [];
    return closeBefore(line, index);
  }
  // It holds what it wrote until that is taken.
  if (!wants) return;
  station.work = station.work.filter((other) => other !== op);
  if (wants === "an item" && !station.hasReturned) {
    return void station.idle.push(op);
  }
  // It wants an item that an operator which has returned doesn't get.
  if (wants === "an item") void close(op);
  // After the end each one returns in its turn, and may give what it holds.
  if (!station.isEnded && !station.hasReturned) {
    // With one item at a time the operator would have returned by now, so
    // it gets no new item: not the generators that wait for one, nor
    // anything before it. Those that have an item go on, and what they
    // share tells them whether theirs still counts.
    station.hasReturned = true;
    for (const other of station.idle) void close(other);
    station.idle = [];
  } else if (countOf(station) > 0) return;
  finish(line, index);
};

/** What can be done at operator `index` now, if anything. */
const turnAt = (line: ILine, index: number): ITurn | undefined => {
  const station = line.stations[index]!;
  const next = line.stations[index + 1];

  if (next && hasOutput(station) && takesItem(line, index + 1)) {
    return { call: () => give(line, index + 1, takeFrom(line, index)) };
  }
  if (next && !next.isEnded && isDone(station)) {
    return { tidy: () => void (next.isEnded = true) };
  }
  if (station.isEnded && station.idle.length > 0) {
    return { tidy: () => end(line, index) };
  }
  return undefined;
};

/** The source's item is the work furthest up: a runner gives it on. */
const turnAtSource = (line: ILine): ITurn | undefined => {
  if (!line.arrived || !takesItem(line, 0)) return undefined;
  const { value } = line.arrived;
  return {
    call() {
      line.arrived = undefined;
      return give(line, 0, value);
    },
  };
};

/** What to do next: what the operator furthest down can do. */
const nextTurn = (line: ILine) => {
  for (let at = line.stations.length - 1; at >= 0; at--) {
    const turn = turnAt(line, at);
    if (turn) return turn;
  }
  return turnAtSource(line);
};
/**
 * Does what needs no runner, the furthest down first, up to a call that
 * one has to make. Gives that call, if there is one.
 */
const tidy = (line: ILine) => {
  for (;;) {
    const turn = nextTurn(line);
    if (!turn || "call" in turn) return turn;
    turn.tidy();
  }
};

/**
 * Something has changed: tidies up, and wakes a runner if there is a call
 * to make. Before every generator is started, one that isn't looks done.
 */
export function goOn(line: ILine) {
  if (line.isOver || !line.isBegun) return;
  if (tidy(line)) wake(line);
}

/**
 * A runner: it looks for the call furthest down that it can make, makes
 * it, and waits for its answer. With none to make, it rests until there
 * is one.
 */
async function runner(line: ILine) {
  for (;;) {
    if (line.isOver) return;
    const turn = tidy(line);
    if (!turn) {
      await rest(line);
      continue;
    }
    const answered = turn.call();
    // What is left is for the others.
    goOn(line);
    changed(line);
    await answered;
  }
}

/**
 * The pipeline has started one generator of each operator
 * (`startGenerators`). This does what is left of the start, before any
 * runner:
 *
 * - an operator that didn't ask for an item is placed by what it answered
 *   instead. One that returned needs no item, so those before it are
 *   closed, and those after it get the end, which needs no runner either;
 * - each operator gets the rest of its `copies` generators.
 *
 * The line may be done by then. If not, its runners find the generators
 * all waiting for an item.
 */
export async function startLine(line: ILine) {
  const { stations, copies } = line;
  for (const [index, station] of [...stations.entries()].reverse()) {
    if (station.isClosed) break;
    const { first } = station;
    station.first = undefined;
    if (first) await call(line, index, station.work[0]!, () => first);
    if (line.isOver) return;
    for (
      let copy = countOf(station);
      copy < copies && isStarting(station);
      copy++
    ) {
      const op = station.run();
      station.work.push(op);
      await call(line, index, op, () => op.next());
      if (line.isOver) return;
    }
  }
  line.isBegun = true;
  // The end for those after one that has returned, and the source it
  // closed. Each answers by itself.
  for (;;) {
    if (line.isOver || tidy(line) || line.calls === 0) break;
    await quiet(line);
  }
  changed(line);
}

/** Nothing in it goes on: the runners leave. */
const stop = (line: ILine) => {
  line.isOver = true;
  for (const answered of line.awaited.values()) answered.resolve();
  line.awaited.clear();
  for (const rested of line.resting.splice(0)) rested.resolve();
};

const entranceOf = (line: ILine) => line.stations[0]!;
const exitOf = (line: ILine) => line.stations.at(-1)!;

/** Whether it takes an item of the source, or its end, now. */
export const wantsItem = (line: ILine) =>
  line.isBegun &&
  !line.isOver &&
  !line.arrived &&
  !entranceOf(line).isEnded &&
  takesItem(line, 0);

export function giveItem(
  line: ILine,
  input: IteratorResult<unknown, undefined>,
) {
  if (input.done) entranceOf(line).isEnded = true;
  else line.arrived = { value: input.value };
  changed(line);
}

/** The item that goes out next, if it is ready, or the error instead. */
export function outputOfLine(line: ILine): IResult | undefined {
  const { stations } = line;
  const output = outputOf(exitOf(line));
  if (output) return output;
  if (isDone(exitOf(line))) return undefined;
  const at = stations.findIndex(failureOf);
  // An error waits until every item before it is out.
  if (at === -1 || stations.slice(at + 1).some(hasItems)) return undefined;
  return failureOf(stations[at]!);
}

/** Takes that item. */
export function takeItem(line: ILine) {
  takeFrom(line, line.stations.length - 1);
  changed(line);
}

/** Whether an operator in it has failed, so it takes no new item. */
export const hasLineFailed = (line: ILine) =>
  line.stations.some(
    (station) => !!station.failure || station.work.some(hasFailed),
  );

/** Whether all of it has returned. */
export const isLineDone = (line: ILine) => line.isBegun && isDone(exitOf(line));

export function closeLine(line: ILine) {
  closeBefore(line, line.stations.length);
  stop(line);
}

export function failLine(line: ILine, error: unknown) {
  failGenerators(line.stations, error);
  stop(line);
}
