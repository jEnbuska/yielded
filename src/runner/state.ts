// The data of a running pipeline. Everything that runs it is a function over
// this: nothing here has methods or logic of its own.
import type { IYieldedOrder } from "../types.ts";
import {
  fail,
  type IAnyOperator,
  type IOperatorInput,
  type IOperatorResult,
  type IRunOperator,
} from "./protocol.ts";

/** What a line has at one operator. `stations[index]` is operator `index`'s. */
export type IStation = {
  run: IRunOperator<any>;
  /** Its generators that have an item, in the order the items go on in. */
  work: IAnyOperator[];
  /** Its generators that want an item. */
  idle: IAnyOperator[];
  /** It has returned by itself, so it takes no more items. */
  hasReturned: boolean;
  /** No more items will come to it. */
  isEnded: boolean;
  /** It has returned, but isn't done before the source is closed. */
  isClosing: boolean;
  /** It was closed, because nobody gets to what it has. */
  isClosed: boolean;
  /** The error of closing the source. */
  failure?: { error: unknown };
  /**
   * What its first generator answered when it was started, unless it asked
   * for an item: it is still in `work`, until the line places the answer.
   */
  first?: Promise<IOperatorResult>;
};

/**
 * The arrays the runners work on, by the operators' indexes: `stations[index]`
 * is what operator `index` has. The index is also the order work is looked
 * for in, from the last one to the first.
 *
 * Each has two arrays of the operator's generators: `idle`, those that want
 * an item, and `work`, those that have one, in the order of the items. Both
 * are empty until the first read starts the generators.
 */
export const createStations = (operators: IRunOperator<any>[]): IStation[] =>
  operators.map((run) => ({
    run,
    work: [],
    idle: [],
    hasReturned: false,
    isEnded: false,
    isClosing: false,
    isClosed: false,
  }));

const asksForItem = (answer: IOperatorResult) =>
  !answer.done && answer.value?.type === "READ";

/**
 * Starts one generator of each operator, the last operator's first, each up
 * to its first message. It knows nothing of orders, counts or runners: one
 * that asks for an item, as nearly all do, goes to `idle`, and any other
 * answer is kept in `first` for the line.
 *
 * Gives whether every operator asked for an item. One that returns at once,
 * as `take(0)` does, or fails, needs none: nothing before it is started.
 */
export async function startGenerators(
  stations: IStation[],
  isStopped: () => boolean,
): Promise<boolean> {
  let wantItems = true;
  for (const station of stations.toReversed()) {
    const op = station.run();
    // In `work` while it answers, so that whoever stops the pipeline has it.
    station.work.push(op);
    const first = op.next();
    const answer = await first.catch(() => undefined);
    if (isStopped()) return false;
    if (answer && asksForItem(answer)) {
      station.work = [];
      station.idle.push(op);
      continue;
    }
    station.first = first;
    wantItems = false;
    // Only one that wrote something goes on to take items.
    if (!answer || answer.done) break;
  }
  return wantItems;
}

/** Throws `error` at every generator, the last operator's first. */
export function failGenerators(stations: IStation[], error: unknown) {
  for (const { work, idle } of stations.toReversed()) {
    for (const op of [...work, ...idle]) void fail(op, error);
  }
}

/**
 * That something has changed which the pipeline's loop may act on. Whoever
 * changes something says so with `notify`, and the loop waits for it with
 * `nextChange`: what changes in one go is then acted on once.
 */
export type IChanges = { hasChanged: boolean; tell?: () => void };

export function notify(changes: IChanges) {
  changes.hasChanged = true;
  changes.tell?.();
}

export const nextChange = (changes: IChanges) =>
  new Promise<void>((resolve) => {
    const tell = () => {
      changes.hasChanged = false;
      changes.tell = undefined;
      resolve();
    };
    if (changes.hasChanged) tell();
    else changes.tell = tell;
  });

/**
 * The operators with their generators, and the runners that take items
 * through them. An ordered pipeline has one line with `concurrent` runners.
 * An "unordered" one has up to `concurrent` lines of one runner each.
 */
export type ILine = {
  stations: IStation[];
  /** How many runners it can have: the calls it makes at once. */
  concurrent: number;
  /** How many generators each operator has: the items it can hold. */
  copies: number;
  /** Closes the source once an operator has enough, in an ordered pipeline. */
  closeSource?: () => Promise<unknown> | undefined;
  changes: IChanges;
  /** The calls that haven't answered, with what tells the runner of each. */
  awaited: Map<IAnyOperator, () => void>;
  /** The runners with nothing to do, the one that has rested longest first. */
  resting: (() => void)[];
  /** How many runners there are. None starts before there is a call to make. */
  runners: number;
  /**
   * Every call that hasn't answered: of a generator, a runner's or not, and
   * the one that closes the source.
   */
  calls: number;
  /** Tells whoever waits for `calls` to be 0. */
  tellQuiet?: () => void;
  /** An item of the source that no runner has given the first operator yet. */
  arrived?: { value: unknown };
  /** Every generator is started, and those that didn't ask for an item placed. */
  isBegun: boolean;
  /** It was closed or has failed as a whole, so nothing in it goes on. */
  isOver: boolean;
};

export const createLine = (
  line: Pick<
    ILine,
    "stations" | "concurrent" | "copies" | "closeSource" | "changes"
  >,
): ILine => ({
  ...line,
  awaited: new Map(),
  resting: [],
  runners: 0,
  calls: 0,
  isBegun: false,
  isOver: false,
});

/** A pipeline: its options, its source, its lines and its reader. */
export type IPipeline = {
  concurrent: number;
  order: IYieldedOrder;
  signal: AbortSignal;
  /** The first line's. In "unordered" each later line has its own. */
  stations: IStation[];
  readSource: () => Promise<IOperatorInput>;
  closeSource: () => Promise<unknown> | undefined;
  changes: IChanges;

  /** Every line that hasn't returned. */
  lines: ILine[];
  /** Those with something to give, in the order they were ready. */
  ready: ILine[];
  /** Those that haven't asked for their first item yet. */
  starting: ILine[];
  /** How many lines were started. */
  started: number;
  /** No more items come, or are needed. */
  hasEnded: boolean;
  /** A line has failed: its error goes out after what is ready. */
  hasFailed: boolean;

  /** An item of the source, until a line takes it. The end stays. */
  arrived?: IOperatorInput;
  isSourceBusy: boolean;

  /** The `next()` that is running. */
  reading?: PromiseWithResolvers<IOperatorInput>;
  /** The reader has a line's item, which the line keeps until the next read. */
  given?: ILine;
  /** An error from between two calls of `next()`. The later one gives it. */
  failure?: { error: unknown };
  /** The calls of `next()` and `return()`, which run one at a time. */
  running: Promise<unknown>;

  isBegun: boolean;
  /** The first read is beginning the pipeline. */
  isBeginning: boolean;
  isFinished: boolean;
  onAbort: () => void;
};
