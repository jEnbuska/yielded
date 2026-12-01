import { describe, expect, test } from "vitest";
import type { IYieldedFlow } from "../../src/general/types.ts";
import { Yielded } from "../../src/index.ts";
import type { IYieldedToSorted } from "../../src/resolvers/apply/toSorted.ts";
import { createTestSets } from "../utils/createTestSets.ts";
import { sleep } from "../utils/sleep.ts";

describe("toSorted", () => {
  describe("puts undefined last without a comparator, like Array.prototype.toSorted", () => {
    const items = ["b", undefined, "z", undefined, "a"];
    createTestSets(items).modes.forEach(({ yielded, mode }) => {
      test(mode, async () => {
        expect(await yielded.toSorted()).toStrictEqual(items.toSorted());
        expect(items.toSorted()).toStrictEqual([
          "a",
          "b",
          "z",
          undefined,
          undefined,
        ]);
      });
    });
  });

  describe("puts undefined last without passing it to the comparator", () => {
    createTestSets([3, undefined, 1, 2]).modes.forEach(({ yielded, mode }) => {
      test(mode, async () => {
        const compared: unknown[] = [];
        const arr = await (
          yielded as IYieldedToSorted<number | undefined, IYieldedFlow>
        ).toSorted((a, b) => {
          compared.push(a, b);
          return a! - b!;
        });
        expect(arr).toStrictEqual([1, 2, 3, undefined]);
        expect(compared).not.toContain(undefined);
      });
    });
  });

  describe("toSorted numbers", () => {
    createTestSets([3, 1, 2]).modes.forEach(({ yielded, mode }) => {
      test(mode, async () => {
        const arr = (await yielded.toSorted(
          (a, z) => a - z,
        )) satisfies number[];
        expect(arr).toStrictEqual([1, 2, 3]);
      });
    });
  });

  describe("toSorted without comparator", () => {
    createTestSets(["a", "x", "b"]).modes.forEach(({ yielded, mode }) => {
      test(mode, async () => {
        const arr = (await yielded.toSorted()) satisfies string[];
        expect(arr).toStrictEqual(["a", "b", "x"]);
      });
    });
  });

  describe("toSorted empty", () => {
    createTestSets<number>([]).modes.forEach(({ yielded, mode }) => {
      test(mode, async () => {
        const arr = (await yielded.toSorted(
          (a, z) => a - z,
        )) satisfies number[];
        expect(arr).toStrictEqual([]);
      });
    });
  });

  test("toSorted parallel 3", async () => {
    expect(
      await (Yielded.from<number>([500, 30, 100, 50])
        .map((value) => sleep(value).then(() => value))
        .parallel(3)
        .toSorted((a, z) => a - z) satisfies Promise<number[]>),
    ).toStrictEqual([30, 50, 100, 500]);
  });

  test("toSorted parallel all", async () => {
    expect(
      await (Yielded.from<number>([500, 30, 100, 50])
        .map((value) => sleep(value).then(() => value))
        .parallel(10)
        .toSorted((a, z) => a - z) satisfies Promise<number[]>),
    ).toStrictEqual([30, 50, 100, 500]);
  });
});
