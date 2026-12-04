import { describe, expect, expectTypeOf, test, vi } from "vitest";
import { Yielded } from "../../src/index.ts";
import type { IYieldedReduce } from "../../src/resolvers/apply/reduce.ts";
import { tracked } from "../utils/inputs.ts";
import { describeResolver } from "../utils/resolvers.ts";
import { sleep } from "../utils/sleep.ts";

// reduce's own behaviour (tests/CLAUDE.md). What every resolver does, and
// its wiring in each flow, is in tests/contracts/.

const initial = { total: 0 };
const initialPromise = Promise.resolve(0);

describeResolver("reduce", {
  "sums the items, starting from the first": {
    input: [1, 2, 3],
    args: [(acc: number, n: number) => acc + n],
    expected: 6,
  },
  "passes each item's index, from 1 without an initial value": {
    input: ["a", "b", "c"],
    args: [(acc: string, s: string, i: number) => `${acc},${i}:${s}`],
    expected: "a,1:b,2:c",
  },
  "passes each item's index, from 0 with an initial value": {
    input: ["a", "b", "c"],
    args: [(acc: string, s: string, i: number) => `${acc}${i}:${s},`, ""],
    expected: "0:a,1:b,2:c,",
  },
  "builds a value of another type from the initial value": {
    input: [1, 2, 3],
    args: [(acc: number[], n: number) => [...acc, n], []],
    expected: [1, 2, 3],
  },
  "returns the initial value from an empty input": {
    input: [],
    args: [(acc: number, n: number) => acc + n, 0],
    expected: 0,
  },
  "throws a TypeError on an empty input without an initial value": {
    input: [],
    args: [(acc: number, n: number) => acc + n],
    throws: TypeError,
  },
  "passes the initial value to the first call as it is": {
    input: [1, 2],
    args: [(acc, _, i: number) => (i === 0 ? acc === initial : acc), initial],
    expected: true,
  },
  "passes a Promise initial value to the first call without awaiting it": {
    input: [1, 2],
    args: [
      (acc, _, i: number) => (i === 0 ? acc === initialPromise : acc),
      initialPromise,
    ],
    expected: true,
  },
  "awaits the Promise its reducer returns": {
    flows: ["async", "parallel"],
    input: [1, 2, 3],
    args: [async (acc: number, n: number) => acc + n],
    expected: 6,
  },
});

// Until #257 tests a failing callback through the pipeline for every
// resolver, in tests/contracts/.
describe("reduce in a pipeline, when its reducer fails", () => {
  // Typed as the async flow's reduce, which takes the reducers of all three.
  type IFrom = (input: Iterable<number>) => IYieldedReduce<number, "async">;
  const flows: Array<[string, IFrom]> = [
    ["sync", (input) => Yielded.from(input) as any],
    ["async", (input) => Yielded.from(input).awaited()],
    ["parallel(1)", (input) => Yielded.from(input).parallel(1)],
  ];

  test.each(flows)(
    "%s: stops reading and closes the source",
    async (_, from) => {
      const input = tracked([1, 2, 3, 4, 5]);
      const call = async () =>
        from(input.sync()).reduce((acc, n) => {
          if (n === 2) throw new Error("boom");
          return acc + n;
        }, 0);
      await expect(call()).rejects.toThrow("boom");
      expect(input.log).toStrictEqual({ reads: 2, closed: true });
    },
  );

  test.each(flows.filter(([flow]) => flow !== "sync"))(
    "%s: rejects with the reducer's error, and none unhandled, when the source fails later",
    async (_, from) => {
      const unhandled = vi.fn<(reason: unknown) => void>();
      process.on("unhandledRejection", unhandled);
      try {
        const input = tracked([1, 2, 3], { throwOnRead: 4 });
        const result = from(input.sync()).reduce(async (acc, n) => {
          if (n === 1) throw new Error("reducer boom");
          return acc + n;
        }, 0);
        await expect(result).rejects.toThrow("reducer boom");
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(unhandled).not.toHaveBeenCalled();
      } finally {
        process.off("unhandledRejection", unhandled);
      }
    },
  );
});

// #270's regression tests: the parallel flow starts no reducer call after a
// rejection or an abort.
describe("parallel reduce in a pipeline", () => {
  test("stops calling the reducer after it rejects", async () => {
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

  test("starts no reducer call after the signal aborts", async () => {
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

// Until #88's tests/types.test.ts checks these.
describe("reduce's types: a Promise initial value is a plain TOut", () => {
  const initial = Promise.resolve(0);

  test("sync", () => {
    const sync = Yielded.from([] as number[]);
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
    const awaited = Yielded.from([] as number[]).awaited();
    void awaited.reduce((acc) => {
      expectTypeOf(acc).toEqualTypeOf<Promise<number>>();
      return acc;
    }, initial);
    // @ts-expect-error: the accumulator is the Promise, not a number
    void awaited.reduce((acc, n) => acc + n, initial);
  });

  test("parallel", () => {
    const parallel = Yielded.from([] as number[]).parallel(2);
    void parallel.reduce((acc) => {
      expectTypeOf(acc).toEqualTypeOf<Promise<number>>();
      return acc;
    }, initial);
    // @ts-expect-error: the accumulator is the Promise, not a number
    void parallel.reduce((acc, n) => acc + n, initial);
  });
});
