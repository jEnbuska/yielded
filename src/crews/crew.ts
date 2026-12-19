// A crew takes items through operators, up to a count at a time, in an order.
// A pipeline has one, and so has each `Yielded.compose(…)`.
import type { IOperatorInput, IRunOperator } from "../runner/protocol.ts";
import type { IYieldedConcurrent, IYieldedOrder } from "../types.ts";
import { toConcurrentCount } from "../utils/count.ts";
import { describe } from "../utils/describe.ts";
import { createLine } from "./line.ts";
import { createPool } from "./pool.ts";

export type ICrewOptions = {
  operators: IRunOperator<any>[];
  /** How many runners it has: the calls it makes at once. */
  concurrent: number;
  order: IYieldedOrder;
  /**
   * To be called when something has changed that whoever has the crew may
   * act on: it has an item to give, takes one, has failed or is done.
   */
  onReady(): void;
  /**
   * To be called when no more items are needed. What it gives is awaited
   * before anything after that goes on. A pipeline closes its source in it.
   */
  onEnough?(): Promise<unknown> | undefined;
};

/**
 * Takes items through operators, with up to `concurrent` runners. It goes on
 * by itself: each call an operator answers lets its runners look for work.
 */
export type ICrew = {
  /**
   * Starts every generator in it, the last operator's first, and nothing
   * else: no runner, and no item is read. It resolves once each has given
   * its first message. One that returns at once, as `take(0)` does, needs
   * no item, and the crew may be done by then.
   */
  start(): Promise<void>;
  /** Starts its runners. For one that isn't done after `start()`. */
  run(): void;
  /** Whether it takes an item, or the end, now. */
  wantsItem(): boolean;
  give(input: IOperatorInput): void;
  /** The item that goes out next, if it is ready, or the error instead. */
  output(): { data: unknown } | { error: unknown } | undefined;
  /** Takes that item. */
  take(): void;
  /** Whether it has no item, and only waits for one. */
  isIdle(): boolean;
  /** Whether an operator in it has failed, so it takes no new item. */
  hasFailed(): boolean;
  /** Whether all of it has returned. */
  isDone(): boolean;
  close(): void;
  fail(error: unknown): void;
};

const crews = {
  "many-per-step": createLine,
  "one-per-step": createLine,
  unordered: createPool,
};

/**
 * What creates the crew for an order. One runner is a line of one: a count
 * of 1 has the order "one-per-step".
 */
export const getCrew = (order: IYieldedOrder) => crews[order];

/**
 * Reads the `concurrent` option into a count and an order:
 *
 * - without it, or with a count of 1, one item at a time, which is
 *   "one-per-step": each operator has one item. Another order with a count of
 *   1 is refused, because it would say something that isn't so;
 * - a higher count alone has the order "many-per-step".
 */
export function toCountAndOrder(
  concurrent: IYieldedConcurrent = 1,
): [count: number, order: IYieldedOrder] {
  const pair: readonly unknown[] = Array.isArray(concurrent)
    ? concurrent
    : [concurrent];
  const [given, order] = pair as [number, IYieldedOrder?];
  if (order !== undefined && !Object.hasOwn(crews, order)) {
    const orders = Object.keys(crews).map((name) => `"${name}"`);
    throw new RangeError(
      `{ concurrent: [count, order] }: order must be one of ${orders.join(", ")}, but got ${describe(order)}`,
    );
  }
  const count = toConcurrentCount(given);
  if (count > 1) return [count, order ?? "many-per-step"];
  if (order === undefined || order === "one-per-step") {
    return [count, "one-per-step"];
  }
  throw new RangeError(
    `{ concurrent: [1, "${order}"] }: with a count of 1 the order can only be "one-per-step"`,
  );
}
