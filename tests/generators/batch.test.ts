import { describe, expect, test } from "vitest";
import { Yielded } from "../../src/index.ts";
import { createTestSets } from "../utils/createTestSets.ts";

// batch isn't in the parallel flow.
const batchFlows = ["sync", "async"] as const;
const fromFlow = (flow: (typeof batchFlows)[number], values: number[]) =>
  flow === "sync" ? Yielded.from(values) : Yielded.from(values).awaited();

describe("batch", () => {
  describe("batch without left overs", () => {
    createTestSets([1, 2, 3]).orderedModes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        const result = (await yielded
          .batch((_, indexInBatch) => indexInBatch < 2)
          .toArray()) satisfies number[][];

        expect(result).toStrictEqual([[1, 2, 3]]);
      });
    });
  });

  describe("batch without with 1 left over", () => {
    createTestSets([1, 2, 3, 4]).orderedModes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        const result = (await yielded
          .batch((_, indexInBatch) => indexInBatch < 2)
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
            .batch((_, indexInBatch) => indexInBatch < 2)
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
      "%s: gets each item as latest, with its index in the batch",
      async (flow) => {
        const calls: [number, number][] = [];
        const result = await fromFlow(flow, [1, 2, 3, 4, 5])
          .batch((latest: number, indexInBatch: number) => {
            calls.push([latest, indexInBatch]);
            return indexInBatch < 2;
          })
          .toArray();
        expect(calls).toStrictEqual([
          [1, 0],
          [2, 1],
          [3, 2],
          [4, 0],
          [5, 1],
        ]);
        expect(result).toStrictEqual([
          [1, 2, 3],
          [4, 5],
        ]);
      },
    );

    test.each(batchFlows)(
      "%s: false closes the batch with latest in it, and indexInBatch restarts at 0",
      async (flow) => {
        const indexes: number[] = [];
        const result = await fromFlow(flow, [1, 0, 2, 3, 0, 4])
          .batch((latest: number, indexInBatch: number) => {
            indexes.push(indexInBatch);
            return latest !== 0;
          })
          .toArray();
        expect(indexes).toStrictEqual([0, 1, 0, 1, 2, 0]);
        expect(result).toStrictEqual([[1, 0], [2, 3, 0], [4]]);
      },
    );
  });
});
