// What the runners of a line share.
import type { IAnyOperator, IRunOperator } from "../runner/protocol.ts";

/**
 * What an operator can say of its generators to the line it is in. Without
 * it, the line's order says how many there are, and they give their items
 * on in the order they got them.
 */
type IMany = {
  /** How many generators it has: the items it has at once. */
  copies: number;
  /** Whichever of them writes first, gives its item on first. */
  anyOrder: boolean;
};
const many = new WeakMap<IRunOperator<any>, IMany>();
/** For `Yielded.compose(…)`, whose own `concurrent` is that count. */
export function asMany<T extends IRunOperator<any>>(run: T, options: IMany): T {
  many.set(run, options);
  return run;
}

/** What the line has at one operator. `stations[index]` is operator `index`'s. */
export type IStation = Partial<IMany> & {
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
    ...many.get(run),
    run,
    work: [],
    idle: [],
    hasReturned: false,
    isEnded: false,
    isClosing: false,
    isClosed: false,
  }));
