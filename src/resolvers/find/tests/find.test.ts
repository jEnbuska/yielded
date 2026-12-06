import { describe, expect, test } from "vitest";
import { Yielded } from "../../../index.ts";
import { createTestSets } from "../../../../tests/utils/createTestSets.ts";
describe("find", () => {
  describe("passes the item's index to the predicate", () => {
    createTestSets([10, 20, 30]).modes.forEach(({ yielded, mode }) => {
      test(mode, async () => {
        const indexes: number[] = [];
        // The find types don't declare the index yet (#152)
        const predicate = ((_next: number, index: number) => {
          indexes.push(index);
          return false;
        }) as (next: number) => boolean;
        expect(await yielded.find(predicate)).toBeUndefined();
        expect(indexes.toSorted()).toStrictEqual([0, 1, 2]);
      });
    });
  });

  const numbers = [1, 2, 3];
  describe("find first", () => {
    createTestSets(numbers).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        expect(
          (await yielded.find((it) => it === 1)) satisfies number | undefined,
        ).toBe(1);
      });
    });
  });

  describe("find second", () => {
    createTestSets(numbers).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        expect(
          (await yielded.find((it) => it === 2)) satisfies number | undefined,
        ).toBe(2);
      });
    });
  });

  describe("find last", () => {
    createTestSets(numbers).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        expect(
          (await yielded.find((it) => it === 3)) satisfies number | undefined,
        ).toBe(3);
      });
    });
  });

  describe("find none", () => {
    createTestSets(numbers).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        expect(
          (await yielded.find((it) => it === 4)) satisfies number | undefined,
        ).toBe(undefined);
      });
    });
  });

  test("find with type-guard", () => {
    expect(
      Yielded.from(numbers).find((it): it is 1 => it === 1) satisfies
        | 1
        | undefined,
    ).toStrictEqual(1);
  });

  function find2(value: number) {
    return value === 2;
  }

  describe("from empty", () => {
    createTestSets<number>([]).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        expect((await yielded.find(find2)) satisfies number | void).toBe(
          undefined,
        );
      });
    });
  });
});
