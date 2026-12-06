import { describe, expect, test } from "vitest";
import { Yielded } from "../../../index.ts";
import { createTestSets } from "../../../../tests/utils/createTestSets.ts";
import { simpleMock } from "../../../../tests/utils/simpleMock.ts";
describe("takeWhile", () => {
  const numbers = [-2, -1, 0, 1, 2];
  describe("takeWhile negative", () => {
    createTestSets(numbers).orderedModes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        const callback = simpleMock(numbers);
        const result = await yielded
          .tap(callback)
          .takeWhile((n) => n < 0)
          .toArray();
        expect(result).toStrictEqual([-2, -1]);
        expect(callback.getCalled()).toBe(3);
      });
    });
  });

  describe("takeWhile always", () => {
    createTestSets(numbers).orderedModes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        const callback = simpleMock(numbers);
        const result = (await yielded
          .tap(callback)
          .takeWhile(() => true)
          .toArray()) satisfies number[];
        expect(result).toStrictEqual(numbers);
        expect(callback.getCalled()).toBe(numbers.length);
      });
    });
  });

  describe("takeWhile never", () => {
    createTestSets(numbers).orderedModes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        const callback = simpleMock(numbers);
        const result = (await yielded
          .tap(callback)
          .takeWhile(() => false)
          .toArray()) satisfies number[];
        expect(result).toStrictEqual([]);
        expect(callback.getCalled()).toBe(1);
      });
    });
  });

  describe("the source is closed at the first false, and read no further", () => {
    function createSource() {
      const log: Array<number | "finally"> = [];
      function* source() {
        try {
          for (const n of [1, 2, 3, 4, 5]) {
            log.push(n);
            yield n;
          }
        } finally {
          log.push("finally");
        }
      }
      return { source: source(), log };
    }

    test("sync", () => {
      const { source, log } = createSource();
      const result = Yielded.from(source)
        .takeWhile((n) => n < 3)
        .toArray();
      expect(result).toStrictEqual([1, 2]);
      expect(log).toStrictEqual([1, 2, 3, "finally"]);
    });

    test("async", async () => {
      const { source, log } = createSource();
      const result = await Yielded.from(source)
        .awaited()
        .takeWhile(async (n) => n < 3)
        .toArray();
      expect(result).toStrictEqual([1, 2]);
      expect(log).toStrictEqual([1, 2, 3, "finally"]);
    });
  });

  describe("after parallel(), through awaited() (#322)", () => {
    test("parallel() has no takeWhile", () => {
      expect(Yielded.from([1]).parallel(2)).not.toHaveProperty("takeWhile");
    });

    test("takes the items in the order the parallel steps finish in, and closes the source", async () => {
      const resolvers = new Map<number, () => void>();
      const allCalled = Promise.withResolvers<void>();
      const closed = Promise.withResolvers<void>();
      function* source() {
        try {
          yield* [1, 2, 3, 4, 5, 6];
        } finally {
          closed.resolve();
        }
      }
      const result = Yielded.from(source())
        .parallel(6)
        .map((n) => {
          const { promise, resolve } = Promise.withResolvers<number>();
          resolvers.set(n, () => resolve(n));
          if (resolvers.size === 6) allCalled.resolve();
          return promise;
        })
        .awaited()
        .takeWhile((n) => n < 4)
        .toArray();
      await allCalled.promise;
      for (const n of [3, 1, 2, 6]) resolvers.get(n)!();
      await closed.promise;
      expect(await result).toStrictEqual([3, 1, 2]);
    });

    test("with parallel(1), in the source's order", async () => {
      const result = await Yielded.from([300, 100, 200, 50])
        .parallel(1)
        .map(async (n) => {
          await new Promise((resolve) => setTimeout(resolve, n / 100));
          return n;
        })
        .awaited()
        .takeWhile((n) => n > 60)
        .toArray();
      expect(result).toStrictEqual([300, 100, 200]);
    });
  });
});
