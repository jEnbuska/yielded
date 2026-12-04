import { expect } from "vitest";
import { Yielded } from "../../src/index.ts";

// The pipeline layer's pipelines (tests/CLAUDE.md): one per flow, where
// createTestSets has seven. Operator tests check an operator's own
// behaviour, so a pipeline test only checks that it's wired up in each flow.

export const flows = ["sync", "async", "parallel"] as const;

type IFlow = (typeof flows)[number];

/**
 * A new pipeline over `values` in `flow`: `Yielded.from(values)`, then
 * `.awaited()` or `.parallel(2)`. A pipeline can be read once, so each test
 * makes its own.
 *
 * @example
 * ```ts
 * describe.each(flows)("%s", (flow) => {
 *   test("doubles", async () => {
 *     const result = await fromFlow(flow, [1, 2, 3]).map((n) => n * 2).toArray();
 *     expectItems(flow, result, [2, 4, 6]);
 *   });
 * });
 * ```
 */
export function fromFlow<T>(flow: IFlow, values: T[]) {
  switch (flow) {
    case "sync":
      return Yielded.from(values);
    case "async":
      return Yielded.from(values).awaited();
    case "parallel":
      return Yielded.from(values).parallel(2);
  }
}

/**
 * Expects `actual` to have `expected`'s items: in the same order, except in
 * the parallel flow, which yields items as they settle.
 */
export function expectItems<T>(flow: IFlow, actual: T[], expected: T[]) {
  if (flow === "parallel") {
    expect(actual.toSorted()).toStrictEqual(expected.toSorted());
  } else {
    expect(actual).toStrictEqual(expected);
  }
}
