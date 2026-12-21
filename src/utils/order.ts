import type { IYieldedOrder } from "../types.ts";

/**
 * Throws a `TypeError` that names the operator when the order it runs in
 * starts more than one copy of it. For an operator whose callback looks at
 * the items before the one it is asked about: it says `concurrent: 1`, which
 * "many-per-step" doesn't limit by yet.
 */
export function assertIsOneCopy(
  operator: string,
  order: IYieldedOrder,
): asserts order is "one-per-step" | "unordered" {
  if (order !== "many-per-step") return;
  throw new TypeError(
    `${operator}: it needs its items one at a time, but it runs in the order "many-per-step". Use { concurrent: [count, "one-per-step"] }, or "unordered" for the order they arrive in`,
  );
}
