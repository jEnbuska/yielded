import { describe, expect, test } from "vitest";
import { Yielded } from "../src/index.ts";
import { range, sources, tracked, trackedAsync } from "./utils.ts";

// What each resolver gives a Promise of, over a sync and an async source.

const numbers = [3, 1, 2];

describe.each(sources)(
  "resolvers over a $kind source, with the $runner runner",
  ({ pipe }) => {
    test("return a Promise", () => {
      expect(pipe(numbers).toArray()).toBeInstanceOf(Promise);
    });

    test("toArray", async () => {
      expect(await pipe(numbers).toArray()).toEqual([3, 1, 2]);
      expect(await pipe([]).toArray()).toEqual([]);
    });

    test("toSet", async () => {
      expect(await pipe([1, 2, 1]).toSet()).toEqual(new Set([1, 2]));
    });

    test("toSorted sorts as Array.prototype.sort does", async () => {
      expect(await pipe([10, 9, 1]).toSorted()).toEqual([1, 10, 9]);
      expect(
        await pipe([10, 9, 1]).toSorted((a: number, b: number) => a - b),
      ).toEqual([1, 9, 10]);
    });

    test("toSortedIncrementally gives toSorted's result, equal items in their order", async () => {
      const items = [
        { id: "a", rank: 2 },
        { id: "b", rank: 1 },
        { id: "c", rank: 2 },
        { id: "d", rank: 1 },
      ];
      type IItem = (typeof items)[number];
      const byRank = (a: IItem, b: IItem) => a.rank - b.rank;
      const sorted = await pipe(items).toSortedIncrementally(byRank);
      expect(sorted.map((item: IItem) => item.id)).toEqual([
        "b",
        "d",
        "a",
        "c",
      ]);
      expect(await pipe(["b", "c", "a"]).toSortedIncrementally()).toEqual([
        "a",
        "b",
        "c",
      ]);
    });

    test("toReversed", async () => {
      expect(await pipe(numbers).toReversed()).toEqual([2, 1, 3]);
    });

    test.each([
      [2, [1, 2]],
      [0, []],
      [9, [3, 1, 2]],
    ])("toLast(%s)", async (count, expected) => {
      expect(await pipe(numbers).toLast(count)).toEqual(expected);
    });

    test("toLast throws a RangeError for a count it can't use", async () => {
      await expect((async () => pipe(numbers).toLast(-1))()).rejects.toThrow(
        RangeError,
      );
    });

    test("first and last give an item, or the default value without one", async () => {
      expect(await pipe(numbers).first()).toBe(3);
      expect(await pipe(numbers).last()).toBe(2);
      expect(await pipe([]).first()).toBeUndefined();
      expect(await pipe([]).last()).toBeUndefined();
      expect(await pipe([]).first("none")).toBe("none");
      expect(await pipe([]).last("none")).toBe("none");
      expect(await pipe(numbers).first("none")).toBe(3);
    });

    test("find gives the first item its predicate is truthy for", async () => {
      const found = pipe(numbers).find(
        (n: number, index: number) => n < 3 && index > 0,
      );
      expect(await found).toBe(1);
      expect(await pipe(numbers).find(() => false)).toBeUndefined();
    });

    test("some and every", async () => {
      expect(await pipe(numbers).some((n: number) => n === 1)).toBe(true);
      expect(await pipe(numbers).some((n: number) => n > 3)).toBe(false);
      expect(await pipe([]).some(() => true)).toBe(false);
      expect(await pipe(numbers).every((n: number) => n > 0)).toBe(true);
      expect(await pipe(numbers).every((n: number) => n > 1)).toBe(false);
      expect(await pipe([]).every(() => false)).toBe(true);
    });

    test("count and sumBy", async () => {
      expect(await pipe(numbers).count()).toBe(3);
      expect(await pipe([]).count()).toBe(0);
      expect(
        await pipe(numbers).sumBy((n: number, index: number) => n * index),
      ).toBe(5);
      expect(await pipe([]).sumBy(() => 1)).toBe(0);
    });

    test("minBy and maxBy give the first of the items that score best", async () => {
      const words = ["bb", "a", "cc", "d"];
      const length = (word: string) => word.length;
      expect(await pipe(words).minBy(length)).toBe("a");
      expect(await pipe(words).maxBy(length)).toBe("bb");
    });

    test("minBy and maxBy on an empty pipeline give the default value, or throw without one", async () => {
      const score = (n: number) => n;
      expect(await pipe([]).minBy(score, "none")).toBe("none");
      expect(await pipe([]).maxBy(score, undefined)).toBeUndefined();
      await expect((async () => pipe([]).minBy(score))()).rejects.toThrow(
        TypeError,
      );
      await expect((async () => pipe([]).maxBy(score))()).rejects.toThrow(
        "maxBy",
      );
    });

    test("groupBy gives the items by key, with every group it was given", async () => {
      const parity = (n: number) => (n % 2 === 0 ? "even" : "odd");
      expect(await pipe(numbers).groupBy(parity)).toEqual({
        odd: [3, 1],
        even: [2],
      });
      const grouped = await pipe([1, 3]).groupBy(parity, ["even", "none"]);
      expect(grouped).toEqual({ odd: [1, 3], even: [], none: [] });
      expect(Object.getPrototypeOf(grouped)).toBeNull();
    });

    test("reduce folds from the initial value, or from the first item without one", async () => {
      const calls: unknown[] = [];
      const sum = pipe(numbers).reduce(
        (acc: number, n: number, index: number) => {
          calls.push([acc, n, index]);
          return acc + n;
        },
      );
      expect(await sum).toBe(6);
      expect(calls).toEqual([
        [3, 1, 1],
        [4, 2, 2],
      ]);
      const joined = pipe(numbers).reduce(
        (acc: string, n: number, index: number) => `${acc}${index}:${n} `,
        "",
      );
      expect(await joined).toBe("0:3 1:1 2:2 ");
    });

    test("reduce on an empty pipeline gives the initial value, or throws without one", async () => {
      const add = (acc: number, n: number) => acc + n;
      expect(await pipe([]).reduce(add, 7)).toBe(7);
      expect(await pipe([]).reduce(add, undefined)).toBeUndefined();
      await expect((async () => pipe([]).reduce(add))()).rejects.toThrow(
        TypeError,
      );
    });

    test("forEach calls its callback with each item, and consume reads to the end", async () => {
      const seen: unknown[] = [];
      const done = pipe(numbers).forEach((n: number, index: number) =>
        seen.push([n, index]),
      );
      expect(await done).toBeUndefined();
      expect(seen).toEqual([
        [3, 0],
        [1, 1],
        [2, 2],
      ]);
      const tapped: number[] = [];
      const consumed = pipe(
        numbers,
        Yielded.tap((n: number) => tapped.push(n)),
      ).consume();
      expect(await consumed).toBeUndefined();
      expect(tapped).toEqual(numbers);
    });

    test("a callback that isn't a function throws a TypeError", async () => {
      await expect((async () => pipe(numbers).find("no"))()).rejects.toThrow(
        "find(predicate)",
      );
    });
  },
);

describe("a resolver that has its answer closes the source", () => {
  test.each([
    ["first", (y: any) => y.first(), 1],
    ["find", (y: any) => y.find((n: number) => n === 2), 2],
    ["some", (y: any) => y.some((n: number) => n === 2), 2],
    ["every", (y: any) => y.every((n: number) => n < 2), 2],
  ])("%s, over a sync source", async (_name, resolve, reads) => {
    const { source, log } = tracked(range(Infinity));
    await resolve(Yielded(source));
    expect(log).toEqual({ reads, closed: true });
  });

  test.each([
    ["first", (y: any) => y.first(), 1],
    ["find", (y: any) => y.find((n: number) => n === 2), 2],
    ["some", (y: any) => y.some((n: number) => n === 2), 2],
    ["every", (y: any) => y.every((n: number) => n < 2), 2],
  ])("%s, over an async source", async (_name, resolve, reads) => {
    const { source, log } = trackedAsync(range(Infinity));
    await resolve(Yielded(source));
    expect(log).toEqual({ reads, closed: true });
  });

  test("a resolver whose callback throws closes the source, and the error reaches the caller", async () => {
    const error = new Error("callback");
    const fail = () => {
      throw error;
    };
    const sync = tracked(range(Infinity));
    await expect(Yielded(sync.source).forEach(fail)).rejects.toBe(error);
    expect(sync.log).toEqual({ reads: 1, closed: true });
    const async = trackedAsync(range(Infinity));
    await expect(Yielded(async.source).forEach(fail)).rejects.toBe(error);
    expect(async.log).toEqual({ reads: 1, closed: true });
  });

  test("a resolver that refuses its argument closes the source", async () => {
    const { source, log } = tracked(range(Infinity));
    source.next();
    await expect(Yielded(source).toLast(-1)).rejects.toThrow(RangeError);
    expect(log).toEqual({ reads: 1, closed: true });
  });
});

describe("minBy and maxBy with a score that is NaN reject with a TypeError", () => {
  const scores: Record<string, number> = { unknown: NaN, low: 1, high: 2 };
  const scoreOf = (word: string) => scores[word]!;

  describe("minBy, wherever the item with that score is", () => {
    test("when it is the first item", async () => {
      const words = Yielded(["unknown", "low", "high"]);
      await expect(words.minBy(scoreOf)).rejects.toThrow(TypeError);
    });

    test("when it is between the others", async () => {
      const words = Yielded(["high", "unknown", "low"]);
      await expect(words.minBy(scoreOf)).rejects.toThrow(TypeError);
    });

    test("when it is the last item", async () => {
      const words = Yielded(["high", "low", "unknown"]);
      await expect(words.minBy(scoreOf)).rejects.toThrow(TypeError);
    });
  });

  describe("maxBy, wherever the item with that score is", () => {
    test("when it is the first item", async () => {
      const words = Yielded(["unknown", "low", "high"]);
      await expect(words.maxBy(scoreOf)).rejects.toThrow(TypeError);
    });

    test("when it is between the others", async () => {
      const words = Yielded(["low", "unknown", "high"]);
      await expect(words.maxBy(scoreOf)).rejects.toThrow(TypeError);
    });

    test("when it is the last item", async () => {
      const words = Yielded(["low", "high", "unknown"]);
      await expect(words.maxBy(scoreOf)).rejects.toThrow(TypeError);
    });
  });

  describe("a default value is not given in its place", () => {
    test("by minBy", async () => {
      const words = Yielded(["low", "unknown"]);
      await expect(words.minBy(scoreOf, "none")).rejects.toThrow(TypeError);
    });

    test("by maxBy", async () => {
      const words = Yielded(["low", "unknown"]);
      await expect(words.maxBy(scoreOf, "none")).rejects.toThrow(TypeError);
    });
  });

  describe("the source is closed at that item, and nothing after it is read", () => {
    test("by minBy", async () => {
      const { source, log } = tracked(["low", "unknown", "high"]);
      const words = Yielded(source);
      await expect(words.minBy(scoreOf)).rejects.toThrow(TypeError);
      expect(log).toEqual({ reads: 2, closed: true });
    });

    test("by maxBy", async () => {
      const { source, log } = tracked(["low", "unknown", "high"]);
      const words = Yielded(source);
      await expect(words.maxBy(scoreOf)).rejects.toThrow(TypeError);
      expect(log).toEqual({ reads: 2, closed: true });
    });
  });

  test("the error names the method and the item", async () => {
    const words = Yielded(["low", "unknown", "high"]);
    await expect(words.maxBy(scoreOf)).rejects.toThrow(
      "maxBy(selector): selector gave NaN for the item at index 1",
    );
  });
});

describe("minBy and maxBy with the scores +0 and -0 take them as equal, and give the first", () => {
  const scores: Record<string, number> = { plus: +0, minus: -0 };
  const scoreOf = (word: string) => scores[word]!;

  test("minBy with +0 first", async () => {
    const words = Yielded(["plus", "minus"]);
    expect(await words.minBy(scoreOf)).toBe("plus");
  });

  test("minBy with -0 first", async () => {
    const words = Yielded(["minus", "plus"]);
    expect(await words.minBy(scoreOf)).toBe("minus");
  });

  test("maxBy with +0 first", async () => {
    const words = Yielded(["plus", "minus"]);
    expect(await words.maxBy(scoreOf)).toBe("plus");
  });

  test("maxBy with -0 first", async () => {
    const words = Yielded(["minus", "plus"]);
    expect(await words.maxBy(scoreOf)).toBe("minus");
  });
});

describe("toSorted and toSortedIncrementally check their comparator before anything is read, as Array.prototype.toSorted does", () => {
  const noFunction = 5 as unknown as () => number;

  test("natively, toSorted(5) throws a TypeError", () => {
    expect(() => [3, 1, 2].toSorted(noFunction)).toThrow(TypeError);
  });

  test("toSorted(5) rejects with a TypeError, and nothing is read", async () => {
    const { source, log } = tracked([3, 1, 2]);
    await expect(Yielded(source).toSorted(noFunction)).rejects.toThrow(
      "toSorted(compare): compare must be a function, but got 5",
    );
    expect(log.reads).toBe(0);
  });

  test("toSortedIncrementally(5) rejects with a TypeError, and nothing is read", async () => {
    const { source, log } = tracked([3, 1, 2]);
    await expect(
      Yielded(source).toSortedIncrementally(noFunction),
    ).rejects.toThrow(
      "toSortedIncrementally(compare): compare must be a function, but got 5",
    );
    expect(log.reads).toBe(0);
  });

  test("toSortedIncrementally(5) rejects over one item too, where the comparator is never called", async () => {
    await expect(
      Yielded([1]).toSortedIncrementally(noFunction),
    ).rejects.toThrow(TypeError);
  });

  test("undefined is no comparator: the items are sorted as strings", async () => {
    expect(await Yielded([10, 9, 1]).toSorted(undefined)).toEqual([1, 10, 9]);
    expect(await Yielded([10, 9, 1]).toSortedIncrementally(undefined)).toEqual([
      1, 10, 9,
    ]);
  });
});
