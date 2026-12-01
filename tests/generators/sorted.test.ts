import { describe, expect, test } from "vitest";
import { createTestSets } from "../utils/createTestSets.ts";
describe("sorted", () => {
  describe("puts undefined last, like Array.prototype.toSorted", () => {
    const items = ["b", undefined, "z", "a"];
    createTestSets(items).orderedModes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        expect(await yielded.sorted().toArray()).toStrictEqual([
          "a",
          "b",
          "z",
          undefined,
        ]);
      });
    });
  });

  describe("sort numbers", () => {
    createTestSets([3, 1, 2]).orderedModes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        expect(
          (await yielded.sorted((a, z) => a - z).toArray()) satisfies number[],
        ).toStrictEqual([1, 2, 3]);
      });
    });
  });

  describe("sort strings", () => {
    createTestSets(["d", "x", "a"]).orderedModes.forEach(
      ({ mode, yielded }) => {
        test(mode, async () => {
          expect(
            (await yielded.sorted().toArray()) satisfies string[],
          ).toStrictEqual(["a", "d", "x"]);
        });
      },
    );
  });

  describe("sort empty", () => {
    createTestSets<number>([]).orderedModes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        expect(
          (await yielded.sorted((a, z) => a - z).toArray()) satisfies number[],
        ).toStrictEqual([]);
      });
    });
  });
});
