import { describe, expect, test, vi } from "vitest";
import { Yielded } from "../../src/index.ts";
import type { IYieldedToSorted } from "../../src/resolvers/apply/toSorted.ts";
import { createTestSets } from "../utils/createTestSets.ts";
import { sleep } from "../utils/sleep.ts";

function createTrackedSource(count: number, failAtEnd = false) {
  const state = { pulled: [] as number[], closed: false };
  function* source() {
    try {
      for (let i = 1; i <= count; i++) {
        state.pulled.push(i);
        yield i;
      }
      if (failAtEnd) throw new Error("source boom");
    } finally {
      state.closed = true;
    }
  }
  return { state, source };
}

const trackedFlows = [
  { mode: "sync", create: (it: Iterable<number>) => Yielded.from(it) },
  {
    mode: "async",
    create: (it: Iterable<number>) => Yielded.from(it).awaited(),
  },
  {
    mode: "parallel(1)",
    create: (it: Iterable<number>) => Yielded.from(it).parallel(1),
  },
] as const;

describe("toSorted", () => {
  describe("stops reading and closes the source when compare throws", () => {
    trackedFlows.forEach(({ mode, create }) => {
      test(mode, async () => {
        const { state, source } = createTrackedSource(10);
        const call = async () =>
          create(source()).toSorted(() => {
            throw new Error("boom");
          });
        await expect(call()).rejects.toThrowError("boom");
        expect(state.pulled).toStrictEqual([1, 2]);
        expect(state.closed).toBe(true);
      });
    });
  });

  describe("rejects with compare's error, with no unhandled rejection, when the source fails later", () => {
    trackedFlows
      .filter(({ mode }) => mode !== "sync")
      .forEach(({ mode, create }) => {
        test(mode, async () => {
          const unhandled = vi.fn<(reason: unknown) => void>();
          process.on("unhandledRejection", unhandled);
          try {
            const { source } = createTrackedSource(3, true);
            const result = Promise.resolve(
              (create(source()) as IYieldedToSorted<number, "async">).toSorted(
                async () => {
                  throw new Error("compare boom");
                },
              ),
            );
            await expect(result).rejects.toThrowError("compare boom");
            await new Promise((resolve) => setTimeout(resolve, 10));
            expect(unhandled).not.toHaveBeenCalled();
          } finally {
            process.off("unhandledRejection", unhandled);
          }
        });
      });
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
