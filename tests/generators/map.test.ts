import { describe, expect, test } from "vitest";
import { Yielded } from "../../src/index.ts";
import { mapAsync, mapParallel } from "../../src/generators/apply/map.ts";
import { expectItems, flows, fromFlow } from "../utils/flows.ts";
import { asyncInput, parallelInput } from "../utils/operatorInputs.ts";
import { sleep } from "../utils/sleep.ts";

// The sync flow calls the native Iterator.prototype.map, so map has no sync
// operator tests: its pipeline block covers the sync flow.

// A mapper that fails, by throwing or by rejecting.
const failures = [
  [
    "throws",
    () => {
      throw new Error("mapper");
    },
  ],
  ["rejects", () => Promise.reject(new Error("mapper"))],
] as const;

describe("mapAsync", () => {
  test("maps each item in order, with its index", async () => {
    const input = asyncInput(["a", "b", "c"]);
    const output = input.apply(mapAsync, (s, i) => `${i}:${s}`);
    expect(await Array.fromAsync(output)).toStrictEqual(["0:a", "1:b", "2:c"]);
  });

  test("awaits the mapper's Promise, keeping the order", async () => {
    const input = asyncInput([3, 1, 2]);
    const output = input.apply(mapAsync, async (n) => {
      await sleep(n);
      return n * 10;
    });
    expect(await Array.fromAsync(output)).toStrictEqual([30, 10, 20]);
  });

  test("yields nothing from an empty input, without calling the mapper", async () => {
    let calls = 0;
    const input = asyncInput<number>([]);
    const output = input.apply(mapAsync, (n) => (calls++, n));
    expect(await Array.fromAsync(output)).toStrictEqual([]);
    expect(calls).toBe(0);
  });

  test("reads nothing until it's read", async () => {
    const input = asyncInput([1, 2, 3]);
    const output = input.apply(mapAsync, (n) => n)[Symbol.asyncIterator]();
    expect(input.log.reads).toBe(0);
    expect(await output.next()).toStrictEqual({ done: false, value: 1 });
    expect(input.log.reads).toBe(1);
  });

  test.each(failures)(
    "closes its input when the mapper %s",
    async (_, fail) => {
      const input = asyncInput([1, 2, 3]);
      const output = input.apply(mapAsync, (n) => (n === 2 ? fail() : n));
      await expect(Array.fromAsync(output)).rejects.toThrow("mapper");
      expect(input.log.closed).toBe(true);
      expect(input.log.reads).toBe(2);
    },
  );

  test("closes its input when it's returned early", async () => {
    const input = asyncInput([1, 2, 3]);
    for await (const n of input.apply(mapAsync, (n) => n)) {
      if (n === 1) break;
    }
    expect(input.log.closed).toBe(true);
    expect(input.log.reads).toBe(1);
  });
});

describe("mapParallel", () => {
  test("maps each item, with the index of the order it was read in", async () => {
    const input = parallelInput(["a", "b", "c"], { parallel: 2 });
    const output = input.apply(
      mapParallel,
      (s: string, i: number) => `${i}:${s}`,
    );
    expect((await Array.fromAsync(output)).toSorted()).toStrictEqual([
      "0:a",
      "1:b",
      "2:c",
    ]);
  });

  test("yields each result as it settles, not in the order read", async () => {
    // 1 settles only once 3's mapper has run, after 2 has settled.
    const third = Promise.withResolvers<void>();
    const input = parallelInput([1, 2, 3], { parallel: 2 });
    const output = input.apply(mapParallel, async (n: number) => {
      if (n === 1) await third.promise;
      if (n === 3) third.resolve();
      return n;
    });
    const result = await Array.fromAsync(output);
    expect(result.toSorted()).toStrictEqual([1, 2, 3]);
    expect(result.indexOf(2)).toBeLessThan(result.indexOf(1));
  });

  test.each([1, 2, 4])("runs at most %i mappers at once", async (parallel) => {
    let running = 0;
    let mostRunning = 0;
    const input = parallelInput([1, 2, 3, 4, 5, 6], { parallel });
    const output = input.apply(mapParallel, async (n: number) => {
      mostRunning = Math.max(mostRunning, ++running);
      await sleep(1);
      running--;
      return n;
    });
    expect((await Array.fromAsync(output)).toSorted()).toStrictEqual([
      1, 2, 3, 4, 5, 6,
    ]);
    expect(mostRunning).toBe(parallel);
  });

  test("yields nothing from an empty input, without calling the mapper", async () => {
    let calls = 0;
    const input = parallelInput<number>([], { parallel: 2 });
    const output = input.apply(mapParallel, (n: number) => (calls++, n));
    expect(await Array.fromAsync(output)).toStrictEqual([]);
    expect(calls).toBe(0);
  });

  test("reads nothing until it's read", async () => {
    const input = parallelInput([1, 2, 3], { parallel: 2 });
    const output = input.apply(mapParallel, (n: number) => n);
    expect(input.log.reads).toBe(0);
    await output[Symbol.asyncIterator]().next();
    expect(input.log.reads).toBeGreaterThan(0);
  });

  test.each(failures)(
    "closes its input when the mapper %s",
    async (_, fail) => {
      const input = parallelInput([1, 2, 3, 4], { parallel: 2 });
      const output = input.apply(mapParallel, (n: number) =>
        n === 2 ? fail() : n,
      );
      await expect(Array.fromAsync(output)).rejects.toThrow("mapper");
      expect(input.log.closed).toBe(true);
    },
  );

  test("closes its input when it's returned early", async () => {
    const input = parallelInput([1, 2, 3, 4], { parallel: 2 });
    for await (const n of input.apply(mapParallel, (n: number) => n)) {
      if (n) break;
    }
    expect(input.log.closed).toBe(true);
  });
});

describe("map in a pipeline", () => {
  describe.each(flows)("%s", (flow) => {
    test("maps each item with its index, to the resolver", async () => {
      const result = fromFlow(flow, [1, 2, 3])
        .map((n, i) => n * 10 + i)
        .toArray();
      // A sync pipeline's resolver returns the array itself.
      expect(result instanceof Promise).toBe(flow !== "sync");
      expectItems(flow, await result, [10, 21, 32]);
    });
  });

  test("sync: doesn't await the mapper's Promise", async () => {
    const result = Yielded.from([1, 2, 3])
      .map((n) => Promise.resolve(n))
      .toArray();
    expect(result.every((it) => it instanceof Promise)).toBe(true);
    expect(await Promise.all(result)).toStrictEqual([1, 2, 3]);
  });
});
