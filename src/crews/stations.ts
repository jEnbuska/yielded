// What the runners of a line share.
import type { IAnyOperator, IRunOperator } from "../runner/protocol.ts";
import type { ICrew } from "./crew.ts";

/** What the line has at one operator. `stations[index]` is operator `index`'s. */
export type IStation = {
  run: IRunOperator<any>;
  /** Its generators that have an item, in the order of the items. */
  work: IAnyOperator[];
  /** Its generators that want an item. */
  idle: IAnyOperator[];
  /** A block has a crew of its own, which takes items while it has others. */
  crew?: ICrew;
  /** A block: the items it was given and hasn't given on. */
  inside: number;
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
    inside: 0,
    hasReturned: false,
    isEnded: false,
    isClosing: false,
    isClosed: false,
  }));
