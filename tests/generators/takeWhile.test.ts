import { describe, expect, test } from "vitest";
import { Yielded } from "../../src/index.ts";
import { createTestSets } from "../utils/createTestSets.ts";
import { simpleMock } from "../utils/simpleMock.ts";
describe("takeWhile", () => {
  const numbers = [-2, -1, 0, 1, 2];
  describe("takeWhile negative", () => {
    createTestSets(numbers).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        const callback = simpleMock(numbers);
        const result = await yielded
          .tap(callback)
          .takeWhile((n) => n < 0)
          .toArray();
        expect(result).toStrictEqual([-2, -1]);
        if (mode === "parallel")
          expect(callback.getCalled()).toBeLessThanOrEqual(4);
        else expect(callback.getCalled()).toBe(3);
      });
    });
  });

  describe("takeWhile always", () => {
    createTestSets(numbers).modes.forEach(({ mode, yielded }) => {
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
    createTestSets(numbers).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        const callback = simpleMock(numbers);
        const result = (await yielded
          .tap(callback)
          .takeWhile(() => false)
          .toArray()) satisfies number[];
        expect(result).toStrictEqual([]);
        if (mode === "parallel")
          expect(callback.getCalled()).toBeLessThanOrEqual(2);
        else expect(callback.getCalled()).toBe(1);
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

  describe("parallel with a sync predicate: every item before the first false, none after it", () => {
    for (const count of [1, 2, 3, 5, 50]) {
      test(`parallel(${count}) right after the source`, async () => {
        const read: number[] = [];
        let closed = false;
        function* source() {
          try {
            for (let n = 1; n <= 100; n++) {
              read.push(n);
              yield n;
            }
          } finally {
            closed = true;
          }
        }
        const checked: number[] = [];
        const result = await Yielded.from(source())
          .parallel(count)
          .takeWhile((n) => (checked.push(n), n < 6))
          .toArray();
        expect(result).toStrictEqual([1, 2, 3, 4, 5]);
        // Items read ahead of the first false are dropped unchecked.
        expect(checked).toStrictEqual([1, 2, 3, 4, 5, 6]);
        expect(closed).toBe(true);
        expect(read.length).toBeLessThanOrEqual(5 + count);
      });
    }

    test("after an async step, in the order that step finishes in", async () => {
      const resolvers = new Map<number, () => void>();
      const allCalled = Promise.withResolvers<void>();
      const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
      const result = Yielded.from([1, 2, 3, 4, 5, 6])
        .parallel(6)
        .map((n) => {
          const { promise, resolve } = Promise.withResolvers<number>();
          resolvers.set(n, () => resolve(n));
          if (resolvers.size === 6) allCalled.resolve();
          return promise;
        })
        .takeWhile((n) => n < 4)
        .toArray();
      await allCalled.promise;
      for (const n of [3, 1, 2, 6, 4, 5]) {
        resolvers.get(n)!();
        await tick();
      }
      expect(await result).toStrictEqual([3, 1, 2]);
    });
  });

  describe("parallel: nothing after the first false is yielded (#158)", () => {
    // Calls the predicate for every item and returns a function that settles
    // the predicate of one item, once all `count` predicates are in flight.
    function controlledPredicate(count: number) {
      const pending = new Map<number, (result: boolean) => void>();
      const failing = new Map<number, (error: unknown) => void>();
      const allCalled = Promise.withResolvers<void>();
      const predicate = (n: number) => {
        const { promise, resolve, reject } = Promise.withResolvers<boolean>();
        pending.set(n, resolve);
        failing.set(n, reject);
        if (pending.size === count) allCalled.resolve();
        return promise;
      };
      return { predicate, allCalled: allCalled.promise, pending, failing };
    }

    test("the first false comes first", async () => {
      const { predicate, allCalled, pending } = controlledPredicate(3);
      const result = Yielded.from([1, 5, 2])
        .parallel(3)
        .takeWhile(predicate)
        .toArray();
      await allCalled;
      pending.get(5)!(false);
      pending.get(2)!(true);
      pending.get(1)!(true);
      expect(await result).toStrictEqual([]);
    });

    test("items whose predicate returned true before the first false are kept", async () => {
      const { predicate, allCalled, pending } = controlledPredicate(4);
      const result = Yielded.from([1, 2, 5, 3])
        .parallel(4)
        .takeWhile(predicate)
        .toArray();
      await allCalled;
      pending.get(1)!(true);
      pending.get(5)!(false);
      pending.get(2)!(true);
      pending.get(3)!(true);
      expect(await result).toStrictEqual([1]);
    });

    test("the order is the order the predicates finish in, not the source order", async () => {
      const { predicate, allCalled, pending } = controlledPredicate(3);
      const result = Yielded.from([1, 5, 2])
        .parallel(3)
        .takeWhile(predicate)
        .toArray();
      await allCalled;
      pending.get(2)!(true);
      pending.get(5)!(false);
      pending.get(1)!(true);
      expect(await result).toStrictEqual([2]);
    });

    test("the source is closed at the first false, before the other predicates settle", async () => {
      const { predicate, allCalled, pending } = controlledPredicate(3);
      const closed = Promise.withResolvers<void>();
      function* source() {
        try {
          yield* [1, 5, 2, 7, 8];
        } finally {
          closed.resolve();
        }
      }
      const result = Yielded.from(source())
        .parallel(3)
        .takeWhile(predicate)
        .toArray();
      await allCalled;
      pending.get(5)!(false);
      await closed.promise;
      pending.get(1)!(true);
      pending.get(2)!(true);
      expect(await result).toStrictEqual([]);
    });

    test("a predicate that throws after the first false is ignored", async () => {
      const { predicate, allCalled, pending, failing } = controlledPredicate(3);
      const result = Yielded.from([1, 5, 2])
        .parallel(3)
        .takeWhile(predicate)
        .toArray();
      await allCalled;
      pending.get(5)!(false);
      failing.get(1)!(new Error("late"));
      pending.get(2)!(true);
      expect(await result).toStrictEqual([]);
    });

    test("a predicate that throws before the first false rejects", async () => {
      const { predicate, allCalled, pending, failing } = controlledPredicate(3);
      const result = Yielded.from([1, 5, 2])
        .parallel(3)
        .takeWhile(predicate)
        .toArray();
      await allCalled;
      failing.get(1)!(new Error("early"));
      pending.get(5)!(false);
      pending.get(2)!(true);
      await expect(result).rejects.toThrow("early");
    });

    test("an upstream callback that throws after the first false is ignored", async () => {
      const mapped = controlledPredicate(3);
      const result = Yielded.from([1, 5, 2])
        .parallel(3)
        .map(async (n) => ((await mapped.predicate(n)) ? n : n))
        .takeWhile((n) => n < 3)
        .toArray();
      await mapped.allCalled;
      mapped.pending.get(5)!(true);
      await new Promise((resolve) => setTimeout(resolve, 0));
      mapped.failing.get(1)!(new Error("late"));
      mapped.pending.get(2)!(true);
      expect(await result).toStrictEqual([]);
    });
  });
});
