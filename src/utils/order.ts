import type { IYieldedOrder } from "../types.ts";

/**
 * Throws a `TypeError` that names the operator when it doesn't get one item
 * at a time, in the source's order. For an operator whose callback looks at
 * the items before the one it is asked about.
 */
/**
 * Throws a `TypeError` that names the operator when it is in a `compose` that
 * one runner runs. For an operator that can give more items than it gets:
 * that runner stays with the `compose` while it has an item, so it could
 * never carry on the first of two.
 */
export function assertIsNotComposedForOne(
  operator: string,
  isComposedForOne: boolean,
): asserts isComposedForOne is false {
  if (!isComposedForOne) return;
  throw new TypeError(
    `${operator}: it can give more items than it gets, and it is in a compose that one runner runs, which stays with that compose while it has an item. Give the pipeline or the compose around that compose a concurrent of 2 or more, in an order other than "unordered", or use ${operator} outside a compose`,
  );
}

export function assertIsOnePerStep(
  operator: string,
  order: IYieldedOrder,
): asserts order is "one-per-step" {
  if (order === "one-per-step") return;
  throw new TypeError(
    `${operator}: it needs its items one at a time, in order, but it runs in the order "${order}". Use { concurrent: [count, "one-per-step"] }`,
  );
}
