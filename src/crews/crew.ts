// A crew takes items through operators, up to a count at a time, in an order.
// A pipeline has one, and so has each `Yielded.compose(…)`.
import type { IOperatorInput, IRunOperator } from "../runner/protocol.ts";
import type { ITurn } from "../runner/runner.ts";
import type { IYieldedConcurrent, IYieldedOrder } from "../types.ts";
import { toConcurrentCount } from "../utils/count.ts";
import { describe } from "../utils/describe.ts";
import { createLine } from "./line.ts";
import { createPool } from "./pool.ts";
import { createSolo } from "./solo.ts";

export type ICrewOptions = {
  operators: IRunOperator<any>[];
  /** How many items can be in work at once. */
  concurrent: number;
  order: IYieldedOrder;
  /** To be called at once when something can go on that had to wait. */
  onReady(): void;
  /**
   * To be called when no more items are needed. What it gives is awaited
   * before anything after that goes on. A pipeline closes its source in it.
   */
  onEnough?(): Promise<unknown> | undefined;
};

/** Takes items through operators, up to `concurrent` at a time. */
export type ICrew = {
  /** What to do next: what the operator furthest down can do. */
  nextTurn(): ITurn | undefined;
  /** Whether it takes an item, or the end, now. */
  wantsItem(): boolean;
  give(input: IOperatorInput): void;
  /** The item that goes out next, if it is ready, or the error instead. */
  output(): { data: unknown } | { error: unknown } | undefined;
  /** Takes that item. */
  take(): void;
  /** Whether it has nothing in work, and only waits for an item. */
  isIdle(): boolean;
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

export function startCrew(options: ICrewOptions): ICrew {
  // With one item at a time, every order is the same.
  if (options.concurrent === 1) return createSolo(options);
  return crews[options.order](options);
}

/**
 * Reads the `concurrent` option: one item at a time without it, and a count
 * alone has the order "many-per-step", which gives what one item at a time gives.
 */
export function toCountAndOrder(
  concurrent: IYieldedConcurrent = 1,
): [count: number, order: IYieldedOrder] {
  const pair: readonly unknown[] = Array.isArray(concurrent)
    ? concurrent
    : [concurrent];
  const [count, order = "many-per-step"] = pair as [number, IYieldedOrder?];
  if (Object.hasOwn(crews, order)) return [toConcurrentCount(count), order];
  const orders = Object.keys(crews).map((name) => `"${name}"`);
  throw new RangeError(
    `{ concurrent: [count, order] }: order must be one of ${orders.join(", ")}, but got ${describe(order)}`,
  );
}
