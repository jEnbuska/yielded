import { describe, expect, test } from "vitest";
import { Yielded } from "../../../index.ts";
import {
  describeOperator,
  operators,
  runOperator,
} from "../../../../tests/utils/operators.ts";

// map's own behaviour (tests/CLAUDE.md). What every operator does, and its
// wiring in each flow, is in tests/contracts/.

describeOperator("map", {
  "maps each item, passing its index": {
    input: ["a", "b", "c"],
    args: [(s: string, i: number) => `${i}:${s}`],
    expected: ["0:a", "1:b", "2:c"],
  },
  "awaits the Promise its mapper returns": {
    flows: ["async", "parallel"],
    input: [30, 10, 20],
    args: [(n: number) => new Promise((r) => setTimeout(r, n, n * 2))],
    expected: [60, 20, 40],
  },
});

describe("map, where the flows differ", () => {
  test("sync: yields the Promise its mapper returns, without awaiting it", async () => {
    const result = Yielded.from([1, 2])
      .map((n) => Promise.resolve(n))
      .toArray();
    expect(result.map((it) => it instanceof Promise)).toStrictEqual([
      true,
      true,
    ]);
    expect(await Promise.all(result)).toStrictEqual([1, 2]);
  });

  test("parallel: yields each item as its mapper settles, not in the input's order", async () => {
    // 1's mapper settles only once 3's has run, which is after 2's settled.
    const third = Promise.withResolvers<void>();
    const { output } = runOperator(
      "parallel",
      operators.map,
      [1, 2, 3],
      [
        async (n: number) => {
          if (n === 1) await third.promise;
          if (n === 3) third.resolve();
          return n;
        },
      ],
    );
    const result = await output.toArray();
    expect(result.indexOf(2)).toBeLessThan(result.indexOf(1));
  });
});
