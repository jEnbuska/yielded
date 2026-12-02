import { describe, expect, test } from "vitest";
import type { IYieldedFlow } from "../../src/general/types.ts";
import { Yielded } from "../../src/index.ts";
import type { IYieldedGroupBy } from "../../src/resolvers/apply/groupBy.ts";
import { createTestSets } from "../utils/createTestSets.ts";
describe("groupBy", () => {
  /** The null-prototype object `groupBy` returns, like `Object.groupBy`. */
  function nullProto<T extends object>(record: T): T {
    return Object.assign(Object.create(null), record);
  }

  /**
   * Compares group by group: `toStrictEqual` reads `constructor`, which is a
   * group here. The parallel flow groups items in the order they resolve, so
   * the keys and the items in each group are compared sorted.
   */
  function expectSameGroups(
    actual: Partial<Record<string, number[]>>,
    expected: Partial<Record<string, number[]>>,
  ) {
    expect(Object.keys(actual).toSorted()).toStrictEqual(
      Object.keys(expected).toSorted(),
    );
    for (const key of Object.keys(expected)) {
      expect(actual[key]!.toSorted((a, b) => a - b)).toStrictEqual(
        expected[key],
      );
    }
  }

  describe("works like Object.groupBy, with keys named like Object.prototype properties", () => {
    const keys = [
      "toString",
      "constructor",
      "hasOwnProperty",
      "valueOf",
      "__proto__",
    ];
    const items = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    const keySelector = (n: number) => keys[n % keys.length]!;
    createTestSets(items).modes.forEach(({ yielded, mode }) => {
      test(mode, async () => {
        const groups = await (
          yielded as IYieldedGroupBy<number, IYieldedFlow>
        ).groupBy(keySelector);
        expect(Object.getPrototypeOf(groups)).toBeNull();
        expectSameGroups(groups, Object.groupBy(items, keySelector));
      });
    });
  });

  describe("passes the item's index to keySelector", () => {
    createTestSets([10, 20, 30]).modes.forEach(({ yielded, mode }) => {
      test(mode, async () => {
        const indexes: number[] = [];
        await (yielded as IYieldedGroupBy<number, IYieldedFlow>).groupBy(
          (_next, index) => {
            indexes.push(index);
            return "all";
          },
        );
        expect(indexes.toSorted()).toStrictEqual([0, 1, 2]);
      });
    });
  });

  describe("adds items to listed groups named like Object.prototype properties", () => {
    createTestSets(["a", "b"]).modes.forEach(({ yielded, mode }) => {
      test(mode, async () => {
        const groups = await (
          yielded as IYieldedGroupBy<string, IYieldedFlow>
        ).groupBy(() => "toString", ["toString", "__proto__"]);
        expect(Object.getPrototypeOf(groups)).toBeNull();
        expect(groups.toString.toSorted()).toStrictEqual(["a", "b"]);
        expect(Object.hasOwn(groups, "__proto__")).toBe(true);
        expect(groups.__proto__).toStrictEqual([]);
      });
    });
  });

  function group123(n: number) {
    return Math.max(n % 4, 1);
  }
  describe("without groups", () => {
    const {
      sync,
      awaited,
      awaitedDelayed,
      parallel,
      parallelDelayed,
      mixedParallel,
    } = createTestSets([1, 2, 3, 4]);
    const expected = {
      1: [1, 4],
      2: [2],
      3: [3],
    };
    test("sync", () => {
      const groups = sync.groupBy(group123) satisfies Partial<
        Record<number, number[]>
      >;
      expect(groups).toStrictEqual(nullProto(expected));
    });
    test("awaited", async () => {
      const groups = (await awaited.groupBy(group123)) satisfies Partial<
        Record<number, number[]>
      >;
      expect(groups).toStrictEqual(nullProto(expected));
    });
    test("awaited delayed", async () => {
      const groups = (await awaitedDelayed.groupBy(group123)) satisfies Partial<
        Record<number, number[]>
      >;
      expect(groups).toStrictEqual(nullProto(expected));
    });
    test("parallel", async () => {
      const groups = (await parallel.groupBy(group123)) satisfies Partial<
        Record<number, number[]>
      >;
      expect(groups).toStrictEqual(nullProto(expected));
    });
    test("parallel delayed", async () => {
      const groups = (await parallelDelayed.groupBy(
        group123,
      )) satisfies Partial<Record<number, number[]>>;
      expect(groups).toStrictEqual(nullProto(expected));
    });
    test("mixed parallel", async () => {
      const groups = (await mixedParallel.groupBy(group123)) satisfies Partial<
        Record<number, number[]>
      >;
      expect(groups).toStrictEqual(nullProto(expected));
    });
  });
  describe("with groups", () => {
    const {
      sync,
      awaited,
      awaitedDelayed,
      parallel,
      parallelDelayed,
      mixedParallel,
    } = createTestSets([1, 2, 3, 4]);
    const expected = {
      1: [1, 4],
      2: [2],
      3: [3],
      4: [],
    };
    const g = [1, 2, 4] as const;
    test("sync", () => {
      const groups = sync.groupBy(group123, g) satisfies Partial<
        Record<number, number[]>
      >;
      expect(groups).toStrictEqual(nullProto(expected));
    });
    test("awaited", async () => {
      const groups = (await awaited.groupBy(group123, g)) satisfies Partial<
        Record<number, number[]>
      >;
      expect(groups).toStrictEqual(nullProto(expected));
    });
    test("awaited delayed", async () => {
      const groups = (await awaitedDelayed.groupBy(
        group123,
        g,
      )) satisfies Partial<Record<number, number[]>>;
      expect(groups).toStrictEqual(nullProto(expected));
    });
    test("parallel", async () => {
      const groups = (await parallel.groupBy(group123, g)) satisfies Partial<
        Record<number, number[]>
      >;
      expect(groups).toStrictEqual(nullProto(expected));
    });
    test("parallel delayed", async () => {
      const groups = (await parallelDelayed.groupBy(
        group123,
        g,
      )) satisfies Partial<Record<number, number[]>>;
      expect(groups).toStrictEqual(nullProto(expected));
    });
    test("mixed parallel", async () => {
      const groups = (await mixedParallel.groupBy(
        group123,
        g,
      )) satisfies Partial<Record<number, number[]>>;
      expect(groups).toStrictEqual(nullProto(expected));
    });
  });

  function evenOdd(n: number) {
    return n % 2 ? "odd" : "even";
  }
  describe("even odd", () => {
    const {
      sync,
      awaited,
      awaitedDelayed,
      parallel,
      parallelDelayed,
      mixedParallel,
    } = createTestSets([1, 2, 3, 4]);
    const expected = {
      odd: [1, 3],
      even: [2, 4],
    };
    test("sync", () => {
      const groups = sync.groupBy(evenOdd) satisfies Partial<
        Record<string, number[]>
      >;
      expect(groups).toStrictEqual(nullProto(expected));
    });
    test("awaited", async () => {
      const groups = (await awaited.groupBy(evenOdd)) satisfies Partial<
        Record<string, number[]>
      >;
      expect(groups).toStrictEqual(nullProto(expected));
    });
    test("awaited delayed", async () => {
      const groups = (await awaitedDelayed.groupBy(evenOdd)) satisfies Partial<
        Record<string, number[]>
      >;
      expect(groups).toStrictEqual(nullProto(expected));
    });
    test("parallel", async () => {
      const groups = (await parallel.groupBy(evenOdd)) satisfies Partial<
        Record<string, number[]>
      >;
      expect(groups).toStrictEqual(nullProto(expected));
    });
    test("parallel delayed", async () => {
      const groups = (await parallelDelayed.groupBy(evenOdd)) satisfies Partial<
        Record<string, number[]>
      >;
      expect(groups).toStrictEqual(nullProto(expected));
    });
    test("mixed parallel", async () => {
      const groups = (await mixedParallel.groupBy(evenOdd)) satisfies Partial<
        Record<string, number[]>
      >;
      expect(groups).toStrictEqual(nullProto(expected));
    });
  });

  describe("even odd with groups", () => {
    const g = ["even", "other"] as const;
    const {
      sync,
      awaited,
      awaitedDelayed,
      parallel,
      parallelDelayed,
      mixedParallel,
    } = createTestSets([1, 2, 3, 4]);
    const expected = {
      odd: [1, 3],
      even: [2, 4],
      other: [],
    };
    test("sync", () => {
      const groups = sync.groupBy(evenOdd, g) satisfies Record<
        "even" | "other",
        number[]
      > &
        Partial<Record<"odd", number[]>>;
      expect(groups).toStrictEqual(nullProto(expected));
    });
    test("awaited", async () => {
      const groups = (await awaited.groupBy(evenOdd, g)) satisfies Record<
        "even" | "other",
        number[]
      > &
        Partial<Record<"odd", number[]>>;
      expect(groups).toStrictEqual(nullProto(expected));
    });
    test("awaited delayed", async () => {
      const groups = (await awaitedDelayed.groupBy(
        evenOdd,
        g,
      )) satisfies Record<"even" | "other", number[]> &
        Partial<Record<"odd", number[]>>;
      expect(groups).toStrictEqual(nullProto(expected));
    });
    test("parallel", async () => {
      const groups = (await parallel.groupBy(evenOdd, g)) satisfies Record<
        "even" | "other",
        number[]
      > &
        Partial<Record<"odd", number[]>>;
      expect(groups).toStrictEqual(nullProto(expected));
    });
    test("parallel delayed", async () => {
      const groups = (await parallelDelayed.groupBy(
        evenOdd,
        g,
      )) satisfies Record<"even" | "other", number[]> &
        Partial<Record<"odd", number[]>>;
      expect(groups).toStrictEqual(nullProto(expected));
    });
    test("mixed parallel", async () => {
      const groups = (await mixedParallel.groupBy(evenOdd, g)) satisfies Record<
        "even" | "other",
        number[]
      > &
        Partial<Record<"odd", number[]>>;
      expect(groups).toStrictEqual(nullProto(expected));
    });
  });

  describe("even odd with groups", () => {
    const expected = {
      odd: [1, 3],
      even: [2, 4],
      other: [],
    };
    test("chainable", () => {
      const groups = Yielded.from([1, 2, 3, 4]).groupBy(evenOdd, [
        "even",
        "other",
      ]) satisfies Record<"even" | "other", number[]> &
        Partial<Record<"odd", number[]>>;
      expect(groups).toStrictEqual(nullProto(expected));
    });
  });

  describe("even without groups", () => {
    const expected = {
      odd: [1, 3],
      even: [2, 4],
    };
    test("chainable", () => {
      const groups = Yielded.from([1, 2, 3, 4]).groupBy(evenOdd);
      expect(groups).toStrictEqual(nullProto(expected));
    });
  });

  const numbers = [1, 2, 3];
  const {
    fromResolvedPromises,

    fromPromises,
    fromArray,
    empty,
  } = createTestSets(numbers);
  type ExpectedReturnType = {
    odd: number[];
    even: number[];
  };

  test("from resolved promises", async () => {
    expect(
      await (fromResolvedPromises.groupBy(evenOdd) satisfies Promise<
        Partial<ExpectedReturnType> | undefined
      >),
    ).toStrictEqual(nullProto({ odd: [1, 3], even: [2] }));
  });

  test("from promises", async () => {
    expect(
      (await fromPromises.awaited().groupBy(evenOdd)) satisfies
        | Partial<ExpectedReturnType>
        | undefined,
    ).toStrictEqual(nullProto({ odd: [1, 3], even: [2] }));
  });

  test("from array", () => {
    expect(
      fromArray.groupBy(evenOdd) satisfies Partial<ExpectedReturnType> | void,
    ).toStrictEqual(nullProto({ odd: [1, 3], even: [2] }));
  });

  test("from empty", () => {
    expect(
      empty.groupBy(evenOdd) satisfies Partial<ExpectedReturnType> | void,
    ).toStrictEqual(nullProto({}));
  });
});
