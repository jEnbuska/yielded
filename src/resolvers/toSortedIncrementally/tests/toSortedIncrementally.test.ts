import { describe, expect, test, vi } from "vitest";
import { Yielded } from "../../../index.ts";
import { createTestSets } from "../../../../tests/utils/createTestSets.ts";
import { sleep } from "../../../../tests/utils/sleep.ts";

const asyncCompare = async (a: number, z: number) => a - z;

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
  {
    mode: "async",
    create: (it: Iterable<number>) => Yielded.from(it).awaited(),
  },
  {
    mode: "parallel(1)",
    create: (it: Iterable<number>) => Yielded.from(it).parallel(1),
  },
] as const;

describe("toSortedIncrementally", () => {
  describe("sorts like Array.prototype.toSorted, with an async compare", () => {
    const items = Array.from({ length: 200 }, () =>
      Math.floor(Math.random() * 100),
    );
    createTestSets(items).allAsyncModes.forEach(({ yielded, mode }) => {
      test(mode, async () => {
        expect(
          await (yielded.toSortedIncrementally(asyncCompare) satisfies Promise<
            number[]
          >),
        ).toStrictEqual(items.toSorted((a, z) => a - z));
      });
    });
  });

  describe("takes a compare that returns a number, or a number on some calls and a Promise on others", () => {
    const items = Array.from({ length: 200 }, () =>
      Math.floor(Math.random() * 100),
    );
    const expected = items.toSorted((a, z) => a - z);
    createTestSets(items).allAsyncModes.forEach(({ yielded, mode }) => {
      test(`${mode}, number`, async () => {
        expect(
          await (yielded.toSortedIncrementally(
            (a, z) => a - z,
          ) satisfies Promise<number[]>),
        ).toStrictEqual(expected);
      });
    });
    createTestSets(items).allAsyncModes.forEach(({ yielded, mode }) => {
      test(`${mode}, mixed`, async () => {
        let calls = 0;
        expect(
          await yielded.toSortedIncrementally((a, z) =>
            calls++ % 2 ? a - z : Promise.resolve(a - z),
          ),
        ).toStrictEqual(expected);
      });
    });
  });

  describe("compares as strings without compare", () => {
    const items = [10, 9, 1, 100, 2];
    createTestSets(items).allAsyncModes.forEach(({ yielded, mode }) => {
      test(mode, async () => {
        expect(await yielded.toSortedIncrementally()).toStrictEqual(
          items.toSorted(),
        );
      });
    });
  });

  describe("sorts more items than fit in one chunk", () => {
    const items = Array.from({ length: 5000 }, () => Math.random());
    const flows = [
      ["async", () => Yielded.from(items).awaited()],
      ["parallel", () => Yielded.from(items).parallel(4)],
    ] as const;
    flows.forEach(([mode, create]) => {
      test(mode, async () => {
        expect(
          await create().toSortedIncrementally(asyncCompare),
        ).toStrictEqual(items.toSorted((a, z) => a - z));
      });
    });
  });

  describe("keeps the order of equal items", () => {
    const items = Array.from({ length: 3000 }, (_, index) => ({
      key: index % 7,
      index,
    }));
    const flows = [
      ["async", () => Yielded.from(items).awaited()],
      // parallel(1) inserts the items in the source's order
      ["parallel(1)", () => Yielded.from(items).parallel(1)],
    ] as const;
    flows.forEach(([mode, create]) => {
      test(mode, async () => {
        const sorted = await create().toSortedIncrementally(
          async (a, z) => a.key - z.key,
        );
        expect(sorted).toStrictEqual(items.toSorted((a, z) => a.key - z.key));
      });
    });
  });

  describe("makes O(log n) comparisons per item, on random, sorted and reversed input", () => {
    const n = 2000;
    const inputs = {
      random: Array.from({ length: n }, () => Math.random()),
      sorted: Array.from({ length: n }, (_, i) => i),
      reversed: Array.from({ length: n }, (_, i) => n - i),
    };
    Object.entries(inputs).forEach(([name, items]) => {
      test(name, async () => {
        let comparisons = 0;
        const sorted = await Yielded.from(items)
          .awaited()
          .toSortedIncrementally(async (a, z) => {
            comparisons++;
            return a - z;
          });
        expect(sorted).toStrictEqual(items.toSorted((a, z) => a - z));
        // Two binary searches per item: the chunk, then the position in it
        expect(comparisons).toBeLessThanOrEqual(n * (Math.log2(n) + 2));
      });
    });
  });

  describe("awaits one comparison at a time", () => {
    const flows = [
      ["async", (it: number[]) => Yielded.from(it).awaited()],
      ["parallel(4)", (it: number[]) => Yielded.from(it).parallel(4)],
    ] as const;
    flows.forEach(([mode, create]) => {
      test(mode, async () => {
        const items = Array.from({ length: 30 }, () => Math.random());
        let running = 0;
        let mostRunning = 0;
        const sorted = await create(items).toSortedIncrementally(
          async (a, z) => {
            mostRunning = Math.max(mostRunning, ++running);
            await sleep(1);
            running--;
            return a - z;
          },
        );
        expect(sorted).toStrictEqual(items.toSorted((a, z) => a - z));
        expect(mostRunning).toBe(1);
      });
    });
  });

  describe("reads the next items while comparing only with parallel(n) and n of 2 or more", () => {
    const flows = [
      ["async", (it: Iterable<number>) => Yielded.from(it).awaited(), false],
      [
        "parallel(1)",
        (it: Iterable<number>) => Yielded.from(it).parallel(1),
        false,
      ],
      [
        "parallel(4)",
        (it: Iterable<number>) => Yielded.from(it).parallel(4),
        true,
      ],
    ] as const;
    flows.forEach(([mode, create, readsAhead]) => {
      test(mode, async () => {
        const { state, source } = createTrackedSource(10);
        const readAfterCompare: number[] = [];
        await create(source()).toSortedIncrementally(async (a, z) => {
          await sleep(5);
          readAfterCompare.push(state.pulled.length);
          return a - z;
        });
        // The first comparison is item 2 against item 1
        if (readsAhead) expect(readAfterCompare[0]).toBeGreaterThan(2);
        else expect(readAfterCompare[0]).toBe(2);
      });
    });
  });

  describe("puts undefined last without passing it to compare", () => {
    const items = [3, undefined, 1, undefined, 2];
    createTestSets(items).allAsyncModes.forEach(({ yielded, mode }) => {
      test(mode, async () => {
        const compared: unknown[] = [];
        const sorted = await yielded.toSortedIncrementally(async (a, z) => {
          compared.push(a, z);
          return a! - z!;
        });
        expect(sorted).toStrictEqual([1, 2, 3, undefined, undefined]);
        expect(compared).not.toContain(undefined);
      });
    });
  });

  describe("compares while the source is still being read", () => {
    trackedFlows.forEach(({ mode, create }) => {
      test(mode, async () => {
        const { state, source } = createTrackedSource(10);
        const pulledWhenCompared: number[] = [];
        await create(source()).toSortedIncrementally(async (a, z) => {
          pulledWhenCompared.push(state.pulled.length);
          return a - z;
        });
        expect(pulledWhenCompared[0]).toBeLessThan(10);
      });
    });
  });

  describe("stops reading and closes the source when compare rejects", () => {
    trackedFlows.forEach(({ mode, create }) => {
      test(mode, async () => {
        const { state, source } = createTrackedSource(10);
        const result = create(source()).toSortedIncrementally(async () => {
          throw new Error("boom");
        });
        await expect(result).rejects.toThrowError("boom");
        expect(state.pulled).toStrictEqual([1, 2]);
        expect(state.closed).toBe(true);
      });
    });
  });

  describe("stops reading and closes the source when a sync compare throws", () => {
    trackedFlows.forEach(({ mode, create }) => {
      test(mode, async () => {
        const { state, source } = createTrackedSource(10);
        const result = create(source()).toSortedIncrementally(() => {
          throw new Error("boom");
        });
        await expect(result).rejects.toThrowError("boom");
        expect(state.pulled).toStrictEqual([1, 2]);
        expect(state.closed).toBe(true);
      });
    });
  });

  describe("rejects with compare's error, with no unhandled rejection, when the source fails later", () => {
    trackedFlows.forEach(({ mode, create }) => {
      test(mode, async () => {
        const unhandled = vi.fn<(reason: unknown) => void>();
        process.on("unhandledRejection", unhandled);
        try {
          const { source } = createTrackedSource(3, true);
          const result = create(source()).toSortedIncrementally(async () => {
            throw new Error("compare boom");
          });
          await expect(result).rejects.toThrowError("compare boom");
          await new Promise((resolve) => setTimeout(resolve, 10));
          expect(unhandled).not.toHaveBeenCalled();
        } finally {
          process.off("unhandledRejection", unhandled);
        }
      });
    });
  });

  describe("doesn't call compare again after it rejects", () => {
    const flows = [
      ["async", (it: Iterable<number>) => Yielded.from(it).awaited()],
      ["parallel(4)", (it: Iterable<number>) => Yielded.from(it).parallel(4)],
    ] as const;
    flows.forEach(([mode, create]) => {
      test(mode, async () => {
        let calls = 0;
        const result = create([1, 2, 3, 4, 5, 6, 7, 8]).toSortedIncrementally(
          async () => {
            calls++;
            await sleep(5);
            throw new Error("boom");
          },
        );
        await expect(result).rejects.toThrowError("boom");
        await sleep(50);
        expect(calls).toBe(1);
      });
    });
  });

  describe("rejects with the source's error and closes it", () => {
    trackedFlows.forEach(({ mode, create }) => {
      test(mode, async () => {
        const { state, source } = createTrackedSource(3, true);
        await expect(
          create(source()).toSortedIncrementally(asyncCompare),
        ).rejects.toThrowError("source boom");
        expect(state.closed).toBe(true);
      });
    });
  });

  // #253: once the pipeline's signal aborts, no callback starts
  describe("doesn't call compare after the pipeline's signal aborts", () => {
    const flows = [
      [
        "async",
        (it: Iterable<number>, signal: AbortSignal) =>
          Yielded.from(it, { signal }).awaited(),
      ],
      [
        "parallel(1)",
        (it: Iterable<number>, signal: AbortSignal) =>
          Yielded.from(it, { signal }).parallel(1),
      ],
      [
        "parallel(4)",
        (it: Iterable<number>, signal: AbortSignal) =>
          Yielded.from(it, { signal }).parallel(4),
      ],
    ] as const;
    flows.forEach(([mode, create]) => {
      test(mode, async () => {
        const controller = new AbortController();
        const reason = new Error("aborted by the test");
        const { state, source } = createTrackedSource(200);
        let calls = 0;
        let callsAfterAbort = 0;
        const result = create(
          source(),
          controller.signal,
        ).toSortedIncrementally(async (a, z) => {
          calls++;
          if (controller.signal.aborted) callsAfterAbort++;
          // Abort in the middle of an insertion's binary search
          if (calls === 20) controller.abort(reason);
          await sleep(1);
          return z - a;
        });
        await expect(result).rejects.toBe(reason);
        await sleep(50);
        expect(callsAfterAbort).toBe(0);
        expect(state.closed).toBe(true);
      });
    });
  });

  describe("returns an empty array for an empty source", () => {
    createTestSets<number>([]).allAsyncModes.forEach(({ yielded, mode }) => {
      test(mode, async () => {
        expect(await yielded.toSortedIncrementally(asyncCompare)).toStrictEqual(
          [],
        );
      });
    });
  });

  test("isn't available in the sync flow", () => {
    // @ts-expect-error only the async and parallel flows have it
    expect(Yielded.from([1]).toSortedIncrementally).toBeUndefined();
  });
});
