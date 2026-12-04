import { describe, expect, test } from "vitest";
import { Yielded } from "../../src/index.ts";
import { createTestSets } from "../utils/createTestSets.ts";
import { sleep } from "../utils/sleep.ts";

describe("batch", () => {
  describe("batch without left overs", () => {
    createTestSets([1, 2, 3]).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        const result = (await yielded
          .batch((acc) => acc.length < 3)
          .toArray()) satisfies number[][];

        expect(result).toStrictEqual([[1, 2, 3]]);
      });
    });
  });

  describe("batch without with 1 left over", () => {
    createTestSets([1, 2, 3, 4]).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        const result = (await yielded
          .batch((acc) => acc.length < 3)
          .toArray()) satisfies number[][];

        expect(result).toStrictEqual([[1, 2, 3], [4]]);
      });
    });
  });

  describe("batch without with 2 left over", () => {
    createTestSets([1, 2, 3, 4, 5]).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        const result = (await yielded
          .batch((acc) => acc.length < 3)
          .toArray()) satisfies number[][];
        expect(result).toStrictEqual([
          [1, 2, 3],
          [4, 5],
        ]);
      });
    });
  });

  test("parallel batch stops calling the predicate after it rejects", async () => {
    const calls: number[][] = [];
    const result = Yielded.from([1, 2, 3, 4, 5, 6, 7, 8])
      .parallel(4)
      .batch(async (acc) => {
        calls.push([...acc]);
        await sleep(10);
        if (calls.length === 1) throw new Error("boom");
        return true;
      })
      .toArray();
    await expect(result).rejects.toThrowError("boom");
    await sleep(100);
    expect(calls).toHaveLength(1);
  });

  test("parallel batch starts no predicate call after the signal aborts", async () => {
    const controller = new AbortController();
    let aborted = false;
    let after = 0;
    setTimeout(() => {
      aborted = true;
      controller.abort();
    }, 30);
    const result = Yielded.from(Array.from({ length: 1000 }, (_, i) => i))
      .parallel(4, { signal: controller.signal })
      .batch(async () => {
        if (aborted) after++;
        await sleep(2);
        return true;
      })
      .toArray();
    const error = await result.then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(error).toBe(controller.signal.reason);
    await sleep(50);
    expect(after).toBe(0);
  });
});
