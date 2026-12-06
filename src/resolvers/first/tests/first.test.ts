import { describe, expect, expectTypeOf, test } from "vitest";
import { Yielded } from "../../../index.ts";
import { createTestSets } from "../../../../tests/utils/createTestSets.ts";
import { delay } from "../../../../tests/utils/delay.ts";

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

  // #143: stopping after the first item must close the source (call its
  // `return()`, so its `finally` runs), like `find`, `some` and `take` do.
  describe("closes the source after the first item", () => {
    const flows = [
      {
        mode: "sync",
        first: (source: Iterable<number>) => Yielded.from(source).first(),
      },
      {
        mode: "async",
        first: (source: Iterable<number>) =>
          Yielded.from(source).awaited().first(),
      },
      {
        mode: "parallel",
        first: (source: Iterable<number>) =>
          Yielded.from(source).parallel(1).first(),
      },
    ] as const;
    flows.forEach(({ mode, first }) => {
      test(mode, async () => {
        let closed = false;
        function* source() {
          try {
            yield 1;
            yield 2;
            yield 3;
          } finally {
            closed = true;
          }
        }
        expect(await first(source())).toBe(1);
        expect(closed, "the source's finally block ran").toBe(true);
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

    const signalled = Yielded.from(Promise.resolve<number[]>([]), {
      signal: new AbortController().signal,
    });
    expectTypeOf(signalled.first()).toEqualTypeOf<
      Promise<number | undefined>
    >();
    expectTypeOf(signalled.first(0)).toEqualTypeOf<Promise<number>>();
  });
});
