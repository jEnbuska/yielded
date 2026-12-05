import { describe, expect, test } from "vitest";
import { Yielded } from "../../src/index.ts";
import { createTestSets } from "../utils/createTestSets.ts";
import { sleep } from "../utils/sleep.ts";

// batch isn't in the parallel flow.
const batchFlows = ["sync", "async"] as const;
const fromFlow = (flow: (typeof batchFlows)[number], values: number[]) =>
  flow === "sync" ? Yielded.from(values) : Yielded.from(values).awaited();

describe("batch", () => {
  describe("batch without left overs", () => {
    createTestSets([1, 2, 3]).orderedModes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        const result = (await yielded
          .batch((_, index) => (index + 1) % 3 !== 0)
          .toArray()) satisfies number[][];

        expect(result).toStrictEqual([[1, 2, 3]]);
      });
    });
  });

  describe("batch without with 1 left over", () => {
    createTestSets([1, 2, 3, 4]).orderedModes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        const result = (await yielded
          .batch((_, index) => (index + 1) % 3 !== 0)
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
            .batch((_, index) => (index + 1) % 3 !== 0)
            .toArray()) satisfies number[][];
          expect(result).toStrictEqual([
            [1, 2, 3],
            [4, 5],
          ]);
        });
      },
    );
  });

  describe("the predicate's arguments", () => {
    test.each(batchFlows)(
      "%s: gets each item as latest, with its index among all items",
      async (flow) => {
        const calls: [number, number][] = [];
        const result = await fromFlow(flow, [1, 2, 3, 4, 5])
          .batch((latest: number, index: number) => {
            calls.push([latest, index]);
            return (index + 1) % 3 !== 0;
          })
          .toArray();
        expect(calls).toStrictEqual([
          [1, 0],
          [2, 1],
          [3, 2],
          [4, 3],
          [5, 4],
        ]);
        expect(result).toStrictEqual([
          [1, 2, 3],
          [4, 5],
        ]);
      },
    );

    test.each(batchFlows)(
      "%s: false closes the batch with latest in it, and index goes on counting",
      async (flow) => {
        const indexes: number[] = [];
        const result = await fromFlow(flow, [1, 0, 2, 3, 0, 4])
          .batch((latest: number, index: number) => {
            indexes.push(index);
            return latest !== 0;
          })
          .toArray();
        expect(indexes).toStrictEqual([0, 1, 2, 3, 4, 5]);
        expect(result).toStrictEqual([[1, 0], [2, 3, 0], [4]]);
      },
    );

    test.each(batchFlows)(
      "%s: false on the first item closes a batch of one",
      async (flow) => {
        const result = await fromFlow(flow, [0, 1, 2])
          .batch((latest: number) => latest !== 0)
          .toArray();
        expect(result).toStrictEqual([[0], [1, 2]]);
      },
    );
  });

  describe("after parallel(), through awaited()", () => {
    test("batches the items in the order they finish in", async () => {
      const result = await Yielded.from([1, 2, 3, 4])
        .parallel(4)
        .map((n: number) => sleep(n === 1 ? 30 : 0).then(() => n))
        .awaited()
        .batch((_, index) => (index + 1) % 2 !== 0)
        .toArray();
      expect(result.flat().at(-1)).toBe(1);
      expect(result.map((batch) => batch.length)).toStrictEqual([2, 2]);
    });

    test("keeps the source's order with parallel(1)", async () => {
      const result = await Yielded.from([1, 2, 3, 4])
        .parallel(1)
        .map((n: number) => sleep(n === 1 ? 10 : 0).then(() => n))
        .awaited()
        .batch((_, index) => (index + 1) % 2 !== 0)
        .toArray();
      expect(result).toStrictEqual([
        [1, 2],
        [3, 4],
      ]);
    });
  });
});
