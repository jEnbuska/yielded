import { describe, expect, expectTypeOf, test } from "vitest";
import { Yielded } from "../../src/index.ts";
import { createTestSets } from "../utils/createTestSets.ts";
import { delay } from "../utils/delay.ts";

// The modes are a union of the three classes, whose overloads TypeScript
// can't pick between, so the runtime tests call through this shape. The
// "types" test checks each flow's real return types.
type IFirstable = { first(defaultValue?: unknown): unknown };

describe("first", () => {
  describe("empty returns undefined", () => {
    createTestSets<number>([]).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        expect(await yielded.first()).toBeUndefined();
      });
    });
  });

  describe("empty with default returns the default", () => {
    createTestSets<number>([]).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        expect(await (yielded as IFirstable).first("default")).toBe("default");
      });
    });
  });

  describe("empty with undefined default returns undefined", () => {
    createTestSets<number>([]).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        expect(await (yielded as IFirstable).first(undefined)).toBeUndefined();
      });
    });
  });

  describe("one item", () => {
    createTestSets([7]).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        expect(await yielded.first()).toBe(7);
      });
    });
  });

  describe("one item with default ignores the default", () => {
    createTestSets([7]).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        expect(await (yielded as IFirstable).first(0)).toBe(7);
      });
    });
  });

  describe("one undefined item", () => {
    createTestSets([undefined]).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        expect(await (yielded as IFirstable).first("default")).toBeUndefined();
      });
    });
  });

  describe("many items", () => {
    createTestSets([1, 2, 3]).orderedModes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        expect(await yielded.first()).toBe(1);
      });
    });
  });

  describe("many items with default", () => {
    createTestSets([1, 2, 3]).orderedModes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        expect(await (yielded as IFirstable).first(0)).toBe(1);
      });
    });
  });

  describe("many items, in any order", () => {
    createTestSets([1, 2, 3]).nonOrdered.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        expect([1, 2, 3]).toContain(await yielded.first());
      });
    });
  });

  test("parallel returns the first item to finish", async () => {
    const first = await Yielded.from([30, 10, 20])
      .parallel(3)
      .map((n) => delay(n, n))
      .first();
    expect(first).toBe(10);
  });

  test("types", () => {
    const { sync, awaited, parallel } = createTestSets<number>([]);
    expectTypeOf(sync.first()).toEqualTypeOf<number | undefined>();
    expectTypeOf(sync.first(0)).toEqualTypeOf<number>();
    expectTypeOf(sync.first("none")).toEqualTypeOf<number | string>();
    expectTypeOf(sync.first(null)).toEqualTypeOf<number | null>();
    expectTypeOf(sync.first(undefined)).toEqualTypeOf<number | undefined>();

    expectTypeOf(awaited.first()).toEqualTypeOf<Promise<number | undefined>>();
    expectTypeOf(awaited.first(0)).toEqualTypeOf<Promise<number>>();
    expectTypeOf(awaited.first("none")).toEqualTypeOf<
      Promise<number | string>
    >();

    expectTypeOf(parallel.first()).toEqualTypeOf<Promise<number | undefined>>();
    expectTypeOf(parallel.first(0)).toEqualTypeOf<Promise<number>>();
    expectTypeOf(parallel.first("none")).toEqualTypeOf<
      Promise<number | string>
    >();

    expectTypeOf(sync.withSignal().first()).toEqualTypeOf<number | undefined>();
    expectTypeOf(sync.withSignal().first(0)).toEqualTypeOf<number>();
  });
});
