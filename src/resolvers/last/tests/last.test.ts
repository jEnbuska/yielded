import { describe, expect, expectTypeOf, test } from "vitest";
import { Yielded } from "../../../index.ts";
import { createTestSets } from "../../../../tests/utils/createTestSets.ts";
import { delay } from "../../../../tests/utils/delay.ts";

// The modes are a union of the three classes, whose overloads TypeScript
// can't pick between, so the runtime tests call through this shape. The
// "types" tests check each flow's real return types.
type ILastable = { last(defaultValue?: unknown): unknown };

describe("last", () => {
  describe("empty returns undefined", () => {
    createTestSets<number>([]).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        expect(await (yielded as ILastable).last()).toBeUndefined();
      });
    });
  });

  describe("empty with default returns the default", () => {
    createTestSets<number>([]).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        expect(await (yielded as ILastable).last("default")).toBe("default");
      });
    });
  });

  describe("empty with undefined default returns undefined", () => {
    createTestSets<number>([]).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        expect(await (yielded as ILastable).last(undefined)).toBeUndefined();
      });
    });
  });

  describe("one item", () => {
    createTestSets([7]).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        expect(await (yielded as ILastable).last()).toBe(7);
      });
    });
  });

  describe("one item with default ignores the default", () => {
    createTestSets([7]).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        expect(await (yielded as ILastable).last(0)).toBe(7);
      });
    });
  });

  describe("one undefined item is returned, not the default", () => {
    createTestSets([undefined]).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        expect(await (yielded as ILastable).last("default")).toBeUndefined();
      });
    });
  });

  describe("many items", () => {
    createTestSets([1, 2, 3]).orderedModes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        expect(await (yielded as ILastable).last()).toBe(3);
      });
    });
  });

  describe("many items with default", () => {
    createTestSets([1, 2, 3]).orderedModes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        expect(await (yielded as ILastable).last(0)).toBe(3);
      });
    });
  });

  describe("many items, in any order", () => {
    createTestSets([1, 2, 3]).nonOrdered.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        expect([1, 2, 3]).toContain(await (yielded as ILastable).last());
      });
    });
  });

  test("parallel returns the last item to finish", async () => {
    const last = await Yielded.from([10, 30, 20])
      .parallel(3)
      .map((n) => delay(n, n))
      .last();
    expect(last).toBe(30);
  });

  // The functions are only type-checked, never called: a pipeline can be
  // resolved once.
  describe("types", () => {
    const { sync, awaited, parallel } = createTestSets<number>([]);

    // `Yielded.from` returns the `IYielded` interface, but the exported class
    // is a public type too, typed by its own overloads.
    test("Yielded class", () => {
      expectTypeOf((y: Yielded<number>) => y.last()).returns.toEqualTypeOf<
        number | undefined
      >();
      expectTypeOf((y: Yielded<number>) =>
        y.last(0),
      ).returns.toEqualTypeOf<number>();
    });

    test("sync", () => {
      expectTypeOf(() => sync.last()).returns.toEqualTypeOf<
        number | undefined
      >();
      expectTypeOf(() => sync.last(0)).returns.toEqualTypeOf<number>();
      expectTypeOf(() => sync.last("none")).returns.toEqualTypeOf<
        number | "none"
      >();
      expectTypeOf(() => sync.last(null)).returns.toEqualTypeOf<
        number | null
      >();
      expectTypeOf(() => sync.last(undefined)).returns.toEqualTypeOf<
        number | undefined
      >();
      const signalled = Yielded.from(Promise.resolve<number[]>([]), {
        signal: new AbortController().signal,
      });
      expectTypeOf(() => signalled.last()).returns.toEqualTypeOf<
        Promise<number | undefined>
      >();
      expectTypeOf(() => signalled.last(0)).returns.toEqualTypeOf<
        Promise<number>
      >();
    });

    test("async", () => {
      expectTypeOf(() => awaited.last()).returns.toEqualTypeOf<
        Promise<number | undefined>
      >();
      expectTypeOf(() => awaited.last(0)).returns.toEqualTypeOf<
        Promise<number>
      >();
      expectTypeOf(() => awaited.last("none")).returns.toEqualTypeOf<
        Promise<number | string>
      >();
      expectTypeOf(() => awaited.last(undefined)).returns.toEqualTypeOf<
        Promise<number | undefined>
      >();
    });

    test("parallel", () => {
      expectTypeOf(() => parallel.last()).returns.toEqualTypeOf<
        Promise<number | undefined>
      >();
      expectTypeOf(() => parallel.last(0)).returns.toEqualTypeOf<
        Promise<number>
      >();
      expectTypeOf(() => parallel.last("none")).returns.toEqualTypeOf<
        Promise<number | string>
      >();
      expectTypeOf(() => parallel.last(undefined)).returns.toEqualTypeOf<
        Promise<number | undefined>
      >();
    });
  });
});
