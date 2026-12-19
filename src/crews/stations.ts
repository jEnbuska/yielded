// What the runners of a line share.
import {
  fail,
  type IAnyOperator,
  type IOperatorResult,
  type IRunOperator,
} from "../runner/protocol.ts";

/** What the line has at one operator. `stations[index]` is operator `index`'s. */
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
  /** It has returned, but isn't done before what `onEnough` gave is. */
  isClosing: boolean;
  /** It was closed, because nobody gets to what it has. */
  isClosed: boolean;
  /** The error of what `onEnough` gave. */
  failure?: { error: unknown };
  /**
   * What its first generator answered when it was started, unless it asked
   * for an item: it is still in `work`, until the crew places the answer.
   */
  first?: Promise<IOperatorResult>;
};

/**
 * The data a line's runners share, by the operators' indexes: `stations[index]`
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
 * answer is kept in `first` for the crew.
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
