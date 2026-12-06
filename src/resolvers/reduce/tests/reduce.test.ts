import { describe, expect, test, vi } from "vitest";
import { Yielded } from "../../../index.ts";
import type { IYieldedReduce } from "../index.ts";
import { tracked } from "../../../../tests/utils/inputs.ts";
import { describeResolver } from "../../../../tests/utils/resolvers.ts";
import { sleep } from "../../../../tests/utils/sleep.ts";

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
    flows: ["async"],
    input: [1, 2, 3],
    args: [async (acc: number, n: number) => acc + n],
    expected: 6,
  },
});

// Until #257 tests a failing callback through the pipeline for every
// resolver, in tests/contracts/.
describe("reduce in a pipeline, when its reducer fails", () => {
  // Typed as the async flow's reduce, which takes the reducers of both.
  type IFrom = (input: Iterable<number>) => IYieldedReduce<number, "async">;
  const flows: Array<[string, IFrom]> = [
    ["sync", (input) => Yielded.from(input) as any],
    ["async", (input) => Yielded.from(input).awaited()],
    [
      "parallel(1), then awaited()",
      (input) => Yielded.from(input).parallel(1).awaited(),
    ],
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

// reduce isn't in the parallel flow (#337): after parallel steps, awaited()
// comes first.
describe("reduce after parallel(n) and awaited()", () => {
  // Item n takes 40 - 10n ms, so the later items finish first.
  const slowerFirst = (n: number) => sleep(40 - 10 * n).then(() => n);

  test("gets the items in the order they finish", async () => {
    const result = await Yielded.from([1, 2, 3])
      .parallel(3)
      .map(slowerFirst)
      .awaited()
      .reduce((acc: number[], n) => [...acc, n], []);
    expect(result).toStrictEqual([3, 2, 1]);
  });

  test("gets the items in the source's order after parallel(1)", async () => {
    const result = await Yielded.from([1, 2, 3])
      .parallel(1)
      .map(slowerFirst)
      .awaited()
      .reduce((acc: number[], n) => [...acc, n], []);
    expect(result).toStrictEqual([1, 2, 3]);
  });
});
