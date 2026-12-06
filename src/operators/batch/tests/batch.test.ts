import { describe, expect, test } from "vitest";
import { Yielded } from "../../../index.ts";
import { createTestSets } from "../../../../tests/utils/createTestSets.ts";
import { sleep } from "../../../../tests/utils/sleep.ts";

// The flows batch is in. #91 moves these into the operator table.
const pipelines = {
  sync: (values: number[]) => Yielded.from(values),
  async: (values: number[]) => Yielded.from(values).awaited(),
};

type IPredicateCall = [acc: number[], next: number, index: number];

/** Runs `batch(predicate)` over `values`, and logs each call's arguments. */
async function runBatch(
  flow: keyof typeof pipelines,
  values: number[],
  predicate: (...args: IPredicateCall) => boolean,
) {
  const calls: IPredicateCall[] = [];
  const result = await pipelines[flow](values)
    .batch((acc: number[], next: number, index: number) => {
      calls.push([[...acc], next, index]);
      return predicate(acc, next, index);
    })
    .toArray();
  return { result, calls };
}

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

  describe.each(Object.keys(pipelines) as (keyof typeof pipelines)[])(
    "the predicate (#332), %s",
    (flow) => {
      test("sees the batch without next, then next and its index", async () => {
        const { result, calls } = await runBatch(flow, [1, 2, 3], () => true);
        expect(calls).toStrictEqual([
          [[1], 2, 1],
          [[1, 2], 3, 2],
        ]);
        expect(result).toStrictEqual([[1, 2, 3]]);
      });

      test("false yields the batch, and next starts a new one", async () => {
        const { result } = await runBatch(
          flow,
          [1, 2, 3],
          (_acc, _next, index) => index !== 1,
        );
        expect(result).toStrictEqual([[1], [2, 3]]);
      });

      test("false on every item yields each in a batch of its own", async () => {
        const { result } = await runBatch(flow, [1, 2, 3], () => false);
        expect(result).toStrictEqual([[1], [2], [3]]);
      });

      test("yields the open batch when the source ends", async () => {
        const { result } = await runBatch(
          flow,
          [1, 2, 3, 4, 5],
          (acc) => acc.length < 2,
        );
        expect(result).toStrictEqual([[1, 2], [3, 4], [5]]);
      });

      test("index counts all items, not restarting in each batch", async () => {
        const { calls } = await runBatch(
          flow,
          [10, 20, 30, 40, 50],
          (acc) => acc.length < 2,
        );
        expect(calls.map(([, next, index]) => [next, index])).toStrictEqual([
          [20, 1],
          [30, 2],
          [40, 3],
          [50, 4],
        ]);
      });

      test("is not called for the first item", async () => {
        const { result, calls } = await runBatch(flow, [1], () => false);
        expect(calls).toStrictEqual([]);
        expect(result).toStrictEqual([[1]]);
      });

      test("is not called, and nothing is yielded, for an empty source", async () => {
        const { result, calls } = await runBatch(flow, [], () => true);
        expect(calls).toStrictEqual([]);
        expect(result).toStrictEqual([]);
      });

      test("can look at next to decide", async () => {
        const { result } = await runBatch(
          flow,
          [1, 2, 4, 5, 7],
          (acc, next) => next === acc.at(-1)! + 1,
        );
        expect(result).toStrictEqual([[1, 2], [4, 5], [7]]);
      });
    },
  );

  describe("batch, where the flows differ", () => {
    test("the async flow awaits a Promise from the predicate", async () => {
      const result = await Yielded.from([1, 2, 3, 4, 5])
        .awaited()
        .batch(async (acc: number[]) => {
          await sleep(1);
          return acc.length < 2;
        })
        .toArray();
      expect(result).toStrictEqual([[1, 2], [3, 4], [5]]);
    });
  });
});
