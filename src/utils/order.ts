import type { IYieldedOrder } from "../types.ts";

/**
 * Throws a `TypeError` that names the operator when it doesn't get one item
 * at a time, in the source's order. For an operator whose callback looks at
 * the items before the one it is asked about.
 */
export function assertIsOnePerStep(
  operator: string,
  order: IYieldedOrder,
): asserts order is "one-per-step" {
  if (order === "one-per-step") return;
  throw new TypeError(
    `${operator}: it needs its items one at a time, in order, but it runs in the order "${order}". Use { concurrent: [count, "one-per-step"] }`,
  );
}
