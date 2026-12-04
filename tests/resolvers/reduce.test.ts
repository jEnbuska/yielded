import { describe, expect, expectTypeOf, test, vi } from "vitest";
import type { IYieldedFlow } from "../../src/general/types.ts";
import { Yielded } from "../../src/index.ts";
import type { IYieldedReduce } from "../../src/resolvers/apply/reduce.ts";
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

describe("reduce", () => {
  describe("passes the index of the item, starting at 1 without an initial value", () => {
    createTestSets([10, 20, 30]).modes.forEach(({ yielded, mode }) => {
      test(mode, async () => {
        const indexes: number[] = [];
        await (yielded as IYieldedReduce<number, IYieldedFlow>).reduce(
          (acc, next, index) => {
            indexes.push(index);
            return acc + next;
          },
        );
        expect(indexes.toSorted()).toStrictEqual([1, 2]);
      });
    });
  });

  describe("passes the index of the item, starting at 0 with an initial value", () => {
    createTestSets([10, 20, 30]).modes.forEach(({ yielded, mode }) => {
      test(mode, async () => {
        const indexes: number[] = [];
        await (yielded as IYieldedReduce<number, IYieldedFlow>).reduce(
          (acc, next, index) => {
            indexes.push(index);
            return acc + next;
          },
          0,
        );
        expect(indexes.toSorted()).toStrictEqual([0, 1, 2]);
      });
    });
  });

  describe("stops reading and closes the source when the reducer throws", () => {
    trackedFlows.forEach(({ mode, create }) => {
      test(mode, async () => {
        const { state, source } = createTrackedSource(10);
        const call = async () =>
          (create(source()) as IYieldedReduce<number, IYieldedFlow>).reduce(
            (acc, n) => {
              if (n === 2) throw new Error("boom");
              return acc + n;
            },
            0,
          );
        await expect(call()).rejects.toThrowError("boom");
        expect(state.pulled).toStrictEqual([1, 2]);
        expect(state.closed).toBe(true);
      });
    });
  });

  describe("rejects with the reducer's error, with no unhandled rejection, when the source fails later", () => {
    trackedFlows
      .filter(({ mode }) => mode !== "sync")
      .forEach(({ mode, create }) => {
        test(mode, async () => {
          const unhandled = vi.fn<(reason: unknown) => void>();
          process.on("unhandledRejection", unhandled);
          try {
            const { source } = createTrackedSource(3, true);
            const result = (
              create(source()) as IYieldedReduce<number, "async">
            ).reduce(async (acc, n) => {
              if (n === 1) throw new Error("reducer boom");
              return acc + n;
            }, 0);
            await expect(result).rejects.toThrowError("reducer boom");
            await new Promise((resolve) => setTimeout(resolve, 10));
            expect(unhandled).not.toHaveBeenCalled();
          } finally {
            process.off("unhandledRejection", unhandled);
          }
        });
      });
  });

  describe("sum chainable", () => {
    createTestSets([1, 2, 3]).modes.forEach(({ yielded, mode }) => {
      test(mode, async () => {
        const sum = await yielded.reduce((acc, v) => acc + v);
        expect(sum).toBe(6);
      });
    });
  });

  describe("empty sum", () => {
    createTestSets<number>([]).modes.forEach(({ yielded, mode }) => {
      test(`${mode} with initial value `, async () => {
        const sum = (await (
          yielded as IYieldedReduce<number, IYieldedFlow>
        ).reduce((acc, v) => acc + v, 0)) satisfies number;
        expect(sum).toBe(0);
      });
    });
    createTestSets<number>([]).modes.forEach(({ yielded, mode }) => {
      test(`${mode} with out value `, async () => {
        const call = async (): Promise<number> => {
          return (yielded as IYieldedReduce<number, IYieldedFlow>).reduce(
            (acc, v) => acc + v,
          );
        };
        await expect(call()).rejects.toThrowError(TypeError);
      });
    });
  });

  describe("to array", () => {
    createTestSets<number>([1, 2, 3]).modes.forEach(({ yielded, mode }) => {
      test(`${mode}  `, async () => {
        const array = await (
          yielded as IYieldedReduce<number, IYieldedFlow>
        ).reduce<number[]>((acc, v) => [...acc, v], []);
        expect(array).toStrictEqual([1, 2, 3]);
      });
    });
  });

  describe("passes the initial value to the first reducer call as it is, without awaiting it", () => {
    trackedFlows
      .filter(({ mode }) => mode !== "sync")
      .forEach(({ mode, create }) => {
        test(`${mode} with a plain value`, async () => {
          const initial = { total: 0 };
          const accs: unknown[] = [];
          await (create([1, 2]) as IYieldedReduce<number, "async">).reduce(
            (acc, n) => {
              accs.push(acc);
              return { total: acc.total + n };
            },
            initial,
          );
          expect(accs[0]).toBe(initial);
        });

        test(`${mode} with a Promise`, async () => {
          const initial = Promise.resolve(0);
          const accs: unknown[] = [];
          await (create([1, 2]) as IYieldedReduce<number, "async">).reduce(
            (acc) => {
              accs.push(acc);
              return acc;
            },
            initial,
          );
          expect(accs[0]).toBe(initial);
        });
      });
  });

  describe("types the initial value as a plain TOut", () => {
    const { sync, awaited, parallel } = createTestSets<number>([]);
    const initial = Promise.resolve(0);

    test("sync", () => {
      sync.reduce((acc) => {
        expectTypeOf(acc).toEqualTypeOf<Promise<number>>();
        return acc;
      }, initial);
      expectTypeOf(() =>
        sync.reduce((acc) => acc, initial),
      ).returns.toEqualTypeOf<Promise<number>>();
      // @ts-expect-error: the accumulator is the Promise, not a number
      sync.reduce((acc, n) => acc + n, initial);
    });

    test("async", () => {
      void awaited.reduce((acc) => {
        expectTypeOf(acc).toEqualTypeOf<Promise<number>>();
        return acc;
      }, initial);
      // @ts-expect-error: the accumulator is the Promise, not a number
      void awaited.reduce((acc, n) => acc + n, initial);
    });

    test("parallel", () => {
      void parallel.reduce((acc) => {
        expectTypeOf(acc).toEqualTypeOf<Promise<number>>();
        return acc;
      }, initial);
      // @ts-expect-error: the accumulator is the Promise, not a number
      void parallel.reduce((acc, n) => acc + n, initial);
    });
  });

  test("sync returns the value, not a Promise", () => {
    const sum = Yielded.from([1, 2, 3]).reduce((acc, v) => acc + v, 0);
    expect(sum).toBe(6);
  });

  test("parallel reduce stops calling the reducer after it rejects", async () => {
    let calls = 0;
    const result = Yielded.from([1, 2, 3, 4, 5, 6, 7, 8])
      .parallel(4)
      .reduce(async (acc: number, next: number) => {
        calls++;
        await sleep(10);
        if (calls === 1) throw new Error("boom");
        return acc + next;
      }, 0);
    await expect(result).rejects.toThrowError("boom");
    await sleep(100);
    expect(calls).toBe(1);
  });

  test("parallel reduce starts no reducer call after the signal aborts", async () => {
    const controller = new AbortController();
    let aborted = false;
    let after = 0;
    setTimeout(() => {
      aborted = true;
      controller.abort();
    }, 30);
    const result = Yielded.from(Array.from({ length: 1000 }, (_, i) => i))
      .parallel(4, { signal: controller.signal })
      .reduce(async (acc: number, n: number) => {
        if (aborted) after++;
        await sleep(2);
        return acc + n;
      }, 0);
    const error = await result.then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(error).toBe(controller.signal.reason);
    await sleep(50);
    expect(after).toBe(0);
  });
});
