import { expect } from "vitest";
import { Yielded } from "../../src/index.ts";

export const flows = ["sync", "async", "parallel"] as const;

export type IFlow = (typeof flows)[number];

/** The flows a table entry has: those it gives a function for. */
export const flowsOf = (spec: Partial<Record<IFlow, unknown>>): IFlow[] =>
  flows.filter((flow) => spec[flow]);

/** The `parallel` the tests' parallel flow runs with, unless a test sets it. */
export const defaultParallel = 2;

/**
 * A new pipeline over `values` in `flow`: `Yielded.from(values)`, then
 * `.awaited()` or `.parallel(2)`. A pipeline is read once, so each test
 * makes its own.
 */
export function fromFlow<T>(flow: IFlow, values: Iterable<T>) {
  switch (flow) {
    case "sync":
      return Yielded.from(values);
    case "async":
      return Yielded.from(values).awaited();
    case "parallel":
      return Yielded.from(values).parallel(defaultParallel);
  }
}

/**
 * Expects `actual` to equal `expected`. The parallel flow yields items as
 * they settle, so there an array is compared without its order.
 */
export function expectResult(flow: IFlow, actual: unknown, expected: unknown) {
  if (flow === "parallel" && Array.isArray(actual) && Array.isArray(expected)) {
    expect(actual.toSorted()).toStrictEqual(expected.toSorted());
  } else {
    expect(actual).toStrictEqual(expected);
  }
}
