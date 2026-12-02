import { describe, expect, test } from "vitest";
import { Yielded } from "../../src/index.ts";
import { createTestSets } from "../utils/createTestSets.ts";
import { sleep } from "../utils/sleep.ts";

describe("toSorted", () => {
  describe("puts undefined last without a comparator, like Array.prototype.toSorted", () => {
    const items = ["b", undefined, "z", undefined, "a"];
    createTestSets(items).modes.forEach(({ yielded, mode }) => {
      test(mode, async () => {
        expect(await yielded.toSorted()).toStrictEqual(items.toSorted());
        expect(items.toSorted()).toStrictEqual([
          "a",
          "b",
          "z",
          undefined,
          undefined,
        ]);
      });
    });
  });

  describe("sorts like Array.prototype.toSorted", () => {
    const items = Array.from({ length: 200 }, () =>
      Math.floor(Math.random() * 100),
    );
    createTestSets(items).modes.forEach(({ yielded, mode }) => {
      test(`${mode} with compare`, async () => {
        expect(await yielded.toSorted((a, z) => a - z)).toStrictEqual(
          items.toSorted((a, z) => a - z),
        );
      });
    });
    createTestSets(items).modes.forEach(({ yielded, mode }) => {
      test(`${mode} without compare`, async () => {
        expect(await yielded.toSorted()).toStrictEqual(items.toSorted());
      });
    });
  });

  describe("keeps the order of equal items", () => {
    const items = Array.from({ length: 100 }, (_, index) => ({
      key: index % 3,
      index,
    }));
    createTestSets(items).orderedModes.forEach(({ yielded, mode }) => {
      test(mode, async () => {
        const sorted = await yielded.toSorted((a, z) => a.key - z.key);
        expect(sorted).toStrictEqual(items.toSorted((a, z) => a.key - z.key));
      });
    });
  });

  describe("puts undefined last without passing it to compare", () => {
    const items = [3, undefined, 1, undefined, 2];
    createTestSets(items).modes.forEach(({ yielded, mode }) => {
      test(mode, async () => {
        const compared: unknown[] = [];
        const sorted = await yielded.toSorted((a, z) => {
          compared.push(a, z);
          return a! - z!;
        });
        expect(sorted).toStrictEqual([1, 2, 3, undefined, undefined]);
        expect(compared).not.toContain(undefined);
      });
    });
  });

  describe("calls compare only once the whole source has been read", () => {
    const flows = [
      ["sync", (it: Iterable<number>) => Yielded.from(it)],
      ["async", (it: Iterable<number>) => Yielded.from(it).awaited()],
      ["parallel", (it: Iterable<number>) => Yielded.from(it).parallel(2)],
    ] as const;
    flows.forEach(([mode, create]) => {
      test(mode, async () => {
        let done = false;
        function* source() {
          yield* [3, 1, 2];
          done = true;
        }
        const doneWhenCompared: boolean[] = [];
        await create(source()).toSorted((a, z) => {
          doneWhenCompared.push(done);
          return a - z;
        });
        expect(doneWhenCompared.length).toBeGreaterThan(0);
        expect(doneWhenCompared.every(Boolean)).toBe(true);
      });
    });
  });

  // #212: async toSorted used to keep comparing while reading, so a throwing
  // compare didn't stop the source, and its error could go unhandled
  describe("rejects with the error of a throwing compare or source", () => {
    type Compare = (a: number, z: number) => number;
    const cases = [
      [
        "sync toSorted",
        (it: Iterable<number>, compare: Compare) =>
          Yielded.from(it).toSorted(compare),
      ],
      [
        "async toSorted",
        (it: Iterable<number>, compare: Compare) =>
          Yielded.from(it).awaited().toSorted(compare),
      ],
      [
        "parallel toSorted",
        (it: Iterable<number>, compare: Compare) =>
          Yielded.from(it).parallel(2).toSorted(compare),
      ],
      [
        "sync sorted",
        (it: Iterable<number>, compare: Compare) =>
          Yielded.from(it).sorted(compare).toArray(),
      ],
      [
        "async sorted",
        (it: Iterable<number>, compare: Compare) =>
          Yielded.from(it).awaited().sorted(compare).toArray(),
      ],
    ] as const;
    cases.forEach(([name, sort]) => {
      test(`${name}: compare's error, after the source has been read`, async () => {
        const pulled: number[] = [];
        function* source() {
          for (const item of [3, 1, 2]) {
            pulled.push(item);
            yield item;
          }
        }
        await expect(async () =>
          sort(source(), () => {
            throw new Error("compare boom");
          }),
        ).rejects.toThrow("compare boom");
        expect(pulled).toStrictEqual([3, 1, 2]);
      });
      test(`${name}: the source's error, without calling compare`, async () => {
        function* source() {
          yield* [3, 1, 2];
          throw new Error("source boom");
        }
        let compared = false;
        await expect(async () =>
          sort(source(), (a, z) => {
            compared = true;
            return a - z;
          }),
        ).rejects.toThrow("source boom");
        expect(compared).toBe(false);
      });
    });
  });

  test("takes a compare that returns a number, not a Promise, in every flow", () => {
    const asyncCompare = async (a: number, z: number) => a - z;
    // @ts-expect-error compare must return a number
    void Yielded.from([1]).awaited().toSorted(asyncCompare);
    // @ts-expect-error compare must return a number
    void Yielded.from([1]).parallel(1).toSorted(asyncCompare);
    // @ts-expect-error compare must return a number
    void Yielded.from([1]).awaited().sorted(asyncCompare).toArray();
  });

  describe("toSorted numbers", () => {
    createTestSets([3, 1, 2]).modes.forEach(({ yielded, mode }) => {
      test(mode, async () => {
        const arr = (await yielded.toSorted(
          (a, z) => a - z,
        )) satisfies number[];
        expect(arr).toStrictEqual([1, 2, 3]);
      });
    });
  });

  describe("toSorted without comparator", () => {
    createTestSets(["a", "x", "b"]).modes.forEach(({ yielded, mode }) => {
      test(mode, async () => {
        const arr = (await yielded.toSorted()) satisfies string[];
        expect(arr).toStrictEqual(["a", "b", "x"]);
      });
    });
  });

  describe("toSorted empty", () => {
    createTestSets<number>([]).modes.forEach(({ yielded, mode }) => {
      test(mode, async () => {
        const arr = (await yielded.toSorted(
          (a, z) => a - z,
        )) satisfies number[];
        expect(arr).toStrictEqual([]);
      });
    });
  });

  test("toSorted parallel 3", async () => {
    expect(
      await (Yielded.from<number>([500, 30, 100, 50])
        .map((value) => sleep(value).then(() => value))
        .parallel(3)
        .toSorted((a, z) => a - z) satisfies Promise<number[]>),
    ).toStrictEqual([30, 50, 100, 500]);
  });

  test("toSorted parallel all", async () => {
    expect(
      await (Yielded.from<number>([500, 30, 100, 50])
        .map((value) => sleep(value).then(() => value))
        .parallel(10)
        .toSorted((a, z) => a - z) satisfies Promise<number[]>),
    ).toStrictEqual([30, 50, 100, 500]);
  });
});
