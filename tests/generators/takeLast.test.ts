import { describe, expect, test } from "vitest";
import { LastItems } from "../../src/generators/apply/utils/lastItems.ts";
import { Yielded } from "../../src/index.ts";
import { createTestSets } from "../utils/createTestSets.ts";

describe("takeLast", () => {
  describe("take last when empty", () => {
    createTestSets([]).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        expect(await yielded.takeLast(3).toArray()).toStrictEqual([]);
      });
    });
  });

  describe("take last when count is 0", () => {
    createTestSets([1, 2, 3]).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        expect(await yielded.takeLast(0).toArray()).toStrictEqual([]);
      });
    });
  });

  describe("take last when count is more than number of inputs", () => {
    createTestSets([1, 2, 3]).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        expect(await yielded.takeLast(5).toArray()).toStrictEqual([1, 2, 3]);
      });
    });
  });
  describe("take last when count negative ", () => {
    createTestSets([1, 2, 3]).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        expect(() => yielded.takeLast(-1)).toThrowError(RangeError);
      });
    });
  });

  describe("take last when count less than array length ", () => {
    createTestSets([1, 2, 3]).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        const result = await yielded.takeLast(2).toArray();
        expect(await result).toStrictEqual([2, 3]);
      });
    });
  });

  describe("take last when empty", () => {
    createTestSets<number>([]).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        const result = (await yielded.takeLast(3).toArray()) satisfies number[];
        expect(result).toStrictEqual([]);
      });
    });
  });

  describe("take last when count is 0", () => {
    createTestSets([1, 2, 3]).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        const result = (await yielded.takeLast(0).toArray()) satisfies number[];
        expect(result).toStrictEqual([]);
      });
    });
  });

  describe("take last 1", () => {
    createTestSets([1, 2, 3]).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        expect(await yielded.takeLast(1).toArray()).toStrictEqual([3]);
      });
    });
  });

  describe("take last when count equals the number of inputs", () => {
    createTestSets([1, 2, 3]).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        expect(await yielded.takeLast(3).toArray()).toStrictEqual([1, 2, 3]);
      });
    });
  });

  describe("take last Infinity", () => {
    createTestSets([1, 2, 3]).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        expect(await yielded.takeLast(Infinity).toArray()).toStrictEqual([
          1, 2, 3,
        ]);
      });
    });
  });

  describe("take last when count is NaN throws a RangeError", () => {
    createTestSets([1, 2, 3]).modes.forEach(({ mode, yielded }) => {
      test(mode, () => {
        expect(() => yielded.takeLast(NaN)).toThrowError(RangeError);
      });
    });
  });

  describe("take last when the source wraps the buffer several times", () => {
    // 3 is not a divisor of 11, so the oldest item is in the middle of the
    // buffer at the end
    const numbers = Array.from({ length: 11 }, (_, i) => i);
    const cases = [
      ["sync", () => Yielded.from(numbers).takeLast(3).toArray()],
      ["async", () => Yielded.from(numbers).awaited().takeLast(3).toArray()],
      [
        "parallel",
        () => Yielded.from(numbers).parallel(1).takeLast(3).toArray(),
      ],
    ] as const;
    cases.forEach(([mode, run]) => {
      test(mode, async () => {
        expect(await run()).toStrictEqual([8, 9, 10]);
      });
    });

    test("every count from 1 to 12", async () => {
      for (let count = 1; count <= 12; count++) {
        const expected = numbers.slice(-count);
        expect(Yielded.from(numbers).takeLast(count).toArray()).toStrictEqual(
          expected,
        );
        expect(
          await Yielded.from(numbers).awaited().takeLast(count).toArray(),
        ).toStrictEqual(expected);
        expect(
          await Yielded.from(numbers).parallel(1).takeLast(count).toArray(),
        ).toStrictEqual(expected);
      }
    });
  });

  describe("take last 0 reads the whole source and yields nothing", () => {
    function createSource() {
      const log: Array<number | "finally"> = [];
      function* source() {
        try {
          for (const n of [1, 2, 3]) {
            log.push(n);
            yield n;
          }
        } finally {
          log.push("finally");
        }
      }
      return { source: source(), log };
    }
    const cases = [
      ["sync", (source: Iterable<number>) => Yielded.from(source).takeLast(0)],
      [
        "async",
        (source: Iterable<number>) =>
          Yielded.from(source).awaited().takeLast(0),
      ],
      [
        "parallel",
        (source: Iterable<number>) =>
          Yielded.from(source).parallel(2).takeLast(0),
      ],
    ] as const;
    cases.forEach(([mode, create]) => {
      test(mode, async () => {
        const { source, log } = createSource();
        expect(await create(source).toArray()).toStrictEqual([]);
        expect(log).toStrictEqual([1, 2, 3, "finally"]);
      });
    });
  });

  // The public methods reject NaN and negative counts (toCount), so these
  // reach the buffer only from code inside the library, such as #267's toLast.
  describe("LastItems keeps the meaning push and shift() gave count", () => {
    function keep(count: number, items: number[]) {
      const last = new LastItems<number>(count);
      for (const item of items) last.push(item);
      return last.toArray();
    }
    test("0 keeps nothing", () => {
      expect(keep(0, [1, 2, 3])).toStrictEqual([]);
    });
    test("a negative count keeps nothing", () => {
      expect(keep(-1, [1, 2, 3])).toStrictEqual([]);
    });
    test("NaN keeps every item", () => {
      expect(keep(NaN, [1, 2, 3])).toStrictEqual([1, 2, 3]);
    });
    test("Infinity keeps every item", () => {
      expect(keep(Infinity, [1, 2, 3])).toStrictEqual([1, 2, 3]);
    });
  });
});
