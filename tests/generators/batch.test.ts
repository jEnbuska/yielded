import { describe, expect, test } from "vitest";
import { Yielded } from "../../src/index.ts";
import { createTestSets } from "../utils/createTestSets.ts";
import { sleep } from "../utils/sleep.ts";

describe("batch", () => {
  describe("batch without left overs", () => {
    createTestSets([1, 2, 3]).orderedModes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        const result = (await yielded
          .batch((acc) => acc.length < 3)
          .toArray()) satisfies number[][];

        expect(result).toStrictEqual([[1, 2, 3]]);
      });
    });
  });

  describe("batch without with 1 left over", () => {
    createTestSets([1, 2, 3, 4]).orderedModes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        const result = (await yielded
          .batch((acc) => acc.length < 3)
          .toArray()) satisfies number[][];

        expect(result).toStrictEqual([[1, 2, 3], [4]]);
      });
    });
  });

  describe("batch without with 2 left over", () => {
    createTestSets([1, 2, 3, 4, 5]).orderedModes.forEach(
      ({ mode, yielded }) => {
        test(mode, async () => {
          const result = (await yielded
            .batch((acc) => acc.length < 3)
            .toArray()) satisfies number[][];
          expect(result).toStrictEqual([
            [1, 2, 3],
            [4, 5],
          ]);
        });
      },
    );
  });

  describe("after parallel(), through awaited()", () => {
    test("batches the items in the order they finish in", async () => {
      const result = await Yielded.from([1, 2, 3, 4])
        .parallel(4)
        .map((n: number) => sleep(n === 1 ? 30 : 0).then(() => n))
        .awaited()
        .batch((acc) => acc.length < 2)
        .toArray();
      expect(result.flat().at(-1)).toBe(1);
      expect(result.map((batch) => batch.length)).toStrictEqual([2, 2]);
    });

    test("keeps the source's order with parallel(1)", async () => {
      const result = await Yielded.from([1, 2, 3, 4])
        .parallel(1)
        .map((n: number) => sleep(n === 1 ? 10 : 0).then(() => n))
        .awaited()
        .batch((acc) => acc.length < 2)
        .toArray();
      expect(result).toStrictEqual([
        [1, 2],
        [3, 4],
      ]);
    });
  });
});
