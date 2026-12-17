import { describe, expect, test } from "vitest";
import { Yielded, type ICreateOperator } from "../src/index.ts";
import { later, traced, tracked } from "./utils.ts";

// Yielded.concurrent(count, …operators) runs up to `count` copies of its operators,
// each with one item at a time, and gives each item on as it's ready.

/** A mapper that takes `ms(n)` milliseconds and records how many run at once. */
function slow(ms: (n: number) => number = () => 10) {
  const log = { running: 0, most: 0, started: [] as number[] };
  const mapper = async (n: number) => {
    log.started.push(n);
    log.most = Math.max(log.most, ++log.running);
    await later(undefined, ms(n));
    log.running--;
    return n;
  };
  return { mapper, log };
}

describe("a resolve inside concurrent", () => {
  test("gives each item as it settles, not in the source's order", async () => {
    const { mapper } = slow((n) => n);
    const result = Yielded(
      [30, 10, 20],
      Yielded.concurrent(3, Yielded.resolve(Yielded.map(mapper))),
    ).toArray();
    expect(await result).toEqual([10, 20, 30]);
  });

  test("has up to `count` items in flight at once", async () => {
    const { mapper, log } = slow();
    const result = Yielded(
      [1, 2, 3, 4, 5, 6, 7],
      Yielded.concurrent(3, Yielded.resolve(Yielded.map(mapper))),
    ).toArray();
    expect((await result).toSorted()).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(log.most).toBe(3);
  });

  test("starts the next item as soon as one settles", async () => {
    const { mapper, log } = slow((n) => (n === 1 ? 40 : 5));
    const result = Yielded(
      [1, 2, 3, 4],
      Yielded.concurrent(2, Yielded.resolve(Yielded.map(mapper))),
    ).toArray();
    expect(await result).toEqual([2, 3, 4, 1]);
    expect(log.most).toBe(2);
  });

  test("outside concurrent, a resolve has one item in flight, in order", async () => {
    const { mapper, log } = slow((n) => 10 - n);
    const result = Yielded(
      [1, 2, 3],
      Yielded.resolve(Yielded.map(mapper)),
    ).toArray();
    expect(await result).toEqual([1, 2, 3]);
    expect(log.most).toBe(1);
  });

  test("reads the source no more than `count` items ahead", async () => {
    const { source, log } = tracked();
    const { mapper } = slow();
    const result = Yielded(
      source,
      Yielded.concurrent(3, Yielded.resolve(Yielded.map(mapper))),
      Yielded.take(1),
    ).toArray();
    expect(await result).toEqual([1]);
    expect(log).toEqual({ reads: 3, closed: true });
  });

  test("`count` is for the block, however many resolves are in it", async () => {
    const { mapper, log } = slow((n) => 5 + n);
    const result = Yielded(
      [1, 2, 3, 4, 5, 6],
      Yielded.concurrent(
        2,
        Yielded.resolve(Yielded.map(mapper)),
        Yielded.filter((n) => n !== 3),
        Yielded.resolve(Yielded.map(mapper)),
      ),
    ).toArray();
    expect((await result).toSorted()).toEqual([1, 2, 4, 5, 6]);
    expect(log.most).toBe(2);
  });

  test("an item goes through the whole block without waiting for the others", async () => {
    const order: string[] = [];
    const step = (name: string) => async (n: number) => {
      await later(undefined, n);
      order.push(`${name} ${n}`);
      return n;
    };
    await Yielded(
      [40, 5],
      Yielded.concurrent(
        2,
        Yielded.resolve(Yielded.map(step("first"))),
        Yielded.resolve(Yielded.map(step("second"))),
      ),
    ).consume();
    expect(order).toEqual(["first 5", "second 5", "first 40", "second 40"]);
  });

  test("a resolve after the block is one at a time again", async () => {
    const inside = slow();
    const after = slow();
    const result = Yielded(
      [1, 2, 3, 4],
      Yielded.concurrent(4, Yielded.resolve(Yielded.map(inside.mapper))),
      Yielded.resolve(Yielded.map(after.mapper)),
    ).toArray();
    expect((await result).toSorted()).toEqual([1, 2, 3, 4]);
    expect(inside.log.most).toBe(4);
    expect(after.log.most).toBe(1);
  });

  test("each copy of a block inside a block has its own count", async () => {
    const { mapper, log } = slow();
    const numbers = Array.from({ length: 12 }, (_, index) => index);
    const result = Yielded(
      numbers,
      Yielded.concurrent(
        3,
        Yielded.concurrent(2, Yielded.resolve(Yielded.map(mapper))),
      ),
    ).toArray();
    expect((await result).toSorted((a, b) => a - b)).toEqual(numbers);
    expect(log.most).toBe(6);
  });

  test("works over an async source", async () => {
    const source = (async function* () {
      yield 30;
      yield 10;
      yield 20;
    })();
    const { mapper, log } = slow((n) => n);
    const result = Yielded(
      source,
      Yielded.concurrent(3, Yielded.resolve(Yielded.map(mapper))),
    ).toArray();
    expect(await result).toEqual([10, 20, 30]);
    expect(log.most).toBe(3);
  });
});

describe("a concurrent block", () => {
  test("awaits nothing that isn't in a resolve", async () => {
    const result = Yielded(
      [1, 2],
      Yielded.concurrent(
        3,
        Yielded.map((n) => n * 2),
      ),
    ).toArray();
    expect(await result).toEqual([2, 4]);
    expect(await Yielded([1, 2], Yielded.concurrent(3)).toArray()).toEqual([
      1, 2,
    ]);
    const promises = await Yielded(
      [1, 2],
      Yielded.concurrent(3, Yielded.map(later)),
    ).toArray();
    expect(promises).toEqual([expect.any(Promise), expect.any(Promise)]);
  });

  test("gives what its copies hold together when the source ends", async () => {
    const { mapper } = slow((n) => n);
    const result = Yielded(
      [30, 10, 20],
      Yielded.concurrent(
        3,
        Yielded.resolve(Yielded.map(mapper)),
        Yielded.batch(() => true),
      ),
    ).toArray();
    expect(await result).toEqual([[10, 20, 30]]);
  });

  test.each([
    ["filter", Yielded.filter],
    ["tap", Yielded.tap],
    ["takeWhile", Yielded.takeWhile],
  ] as const)(
    "runs the callback of a resolved %s concurrently",
    async (_name, create) => {
      const { mapper, log } = slow();
      const result = Yielded(
        [1, 2, 3, 4, 5, 6],
        Yielded.concurrent(3, Yielded.resolve(create(mapper))),
      ).toArray();
      expect((await result).toSorted()).toEqual([1, 2, 3, 4, 5, 6]);
      expect(log.most).toBe(3);
    },
  );

  test("gives the items an async filter keeps, as it answers", async () => {
    const result = Yielded(
      [40, 15, 20, 5],
      Yielded.concurrent(
        4,
        Yielded.resolve(Yielded.filter((n) => later(n !== 20, n))),
      ),
    ).toArray();
    expect(await result).toEqual([5, 15, 40]);
  });

  test("its copies share a take, and the source is closed after the last", async () => {
    const { source, log } = tracked();
    const { mapper } = slow();
    const result = Yielded(
      source,
      Yielded.concurrent(
        3,
        Yielded.resolve(Yielded.map(mapper)),
        Yielded.take(2),
      ),
    ).toArray();
    expect((await result).toSorted()).toEqual([1, 2]);
    expect(log).toEqual({ reads: 2, closed: true });
  });

  test("with nothing to await runs every item through one copy", async () => {
    const result = Yielded(
      ["a", "b", "c"],
      Yielded.concurrent(
        3,
        Yielded.map((text, index) => `${index}:${text}`),
      ),
    ).toArray();
    expect(await result).toEqual(["0:a", "1:b", "2:c"]);
  });

  test("is one operator, which pulls the ones before it", async () => {
    const { source, log } = tracked();
    const result = Yielded(
      source,
      Yielded.map((n) => n * 10),
      Yielded.concurrent(2, Yielded.resolve(Yielded.map(later))),
      Yielded.take(3),
    ).toArray();
    expect((await result).toSorted((a, b) => a - b)).toEqual([10, 20, 30]);
    expect(log.closed).toBe(true);
  });

  test("with take(0) after it, nothing is pulled from the source", async () => {
    const { source, log } = tracked();
    const result = Yielded(
      source,
      Yielded.concurrent(3, Yielded.resolve(Yielded.map(later))),
      Yielded.take(0),
    ).toArray();
    expect(await result).toEqual([]);
    expect(log.reads).toBe(0);
  });

  test.each([0, -1, 1.5, 51, NaN])(
    "throws a RangeError for a count of %s",
    (count) => {
      expect(() => Yielded([], Yielded.concurrent(count))).toThrow(RangeError);
    },
  );

  test("with a count of 1 keeps the source's order", async () => {
    const { mapper, log } = slow((n) => 10 - n);
    const result = Yielded(
      [1, 2, 3],
      Yielded.concurrent(1, Yielded.resolve(Yielded.map(mapper))),
    ).toArray();
    expect(await result).toEqual([1, 2, 3]);
    expect(log.most).toBe(1);
  });
});

describe("the copies of a block share what an operator remembers", () => {
  const source = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  // Later items are often ready before earlier ones.
  const wait = () =>
    Yielded.resolve(Yielded.map((n: number) => later(n, n % 3 === 1 ? 20 : 4)));
  const sorted = (items: number[]) => items.toSorted((a, b) => a - b);

  test.each([
    [
      "a block",
      (operator: ICreateOperator<any>) =>
        Yielded.concurrent(3, wait(), operator),
    ],
    [
      "a block in a block",
      (operator: ICreateOperator<any>) =>
        Yielded.concurrent(2, Yielded.concurrent(2, wait(), operator)),
    ],
    [
      "a block in a resolve",
      (operator: ICreateOperator<any>) =>
        Yielded.resolve(Yielded.concurrent(3, wait(), operator)),
    ],
  ] as [string, (operator: ICreateOperator<any>) => ICreateOperator<any>][])(
    "in %s",
    async (_name, inBlock) => {
      const run = (operator: ICreateOperator<any>) =>
        Yielded(source, inBlock(operator)).toArray();
      expect(sorted(await run(Yielded.take(2)))).toEqual([1, 2]);
      expect(sorted(await run(Yielded.drop(2)))).toEqual([3, 4, 5, 6, 7, 8, 9]);
      expect(await run(Yielded.dropLast(2))).toHaveLength(7);
      expect(sorted(await run(Yielded.map((_item, index) => index)))).toEqual([
        0, 1, 2, 3, 4, 5, 6, 7, 8,
      ]);
      expect(
        await run(Yielded.mapPairwise((a: number, b: number) => [a, b])),
      ).toHaveLength(8);
      const groups = await run(
        Yielded.batch((group: number[]) => group.length < 2),
      );
      expect(groups.map((group: number[]) => group.length)).toEqual([
        2, 2, 2, 2, 1,
      ]);
      expect(sorted(groups.flat())).toEqual(source);
    },
  );

  test("takeWhile stops all of them", async () => {
    const log = tracked();
    const result = await Yielded(
      log.source,
      Yielded.concurrent(
        3,
        Yielded.resolve(Yielded.map((n) => later(n, 5))),
        Yielded.takeWhile((n) => n !== 4),
      ),
    ).toArray();
    expect(result).toEqual([1, 2, 3]);
    expect(log.log.closed).toBe(true);
  });

  test("an awaited batch loses no item, though a group can get too large", async () => {
    const groups = await Yielded(
      source,
      Yielded.concurrent(
        3,
        wait(),
        Yielded.resolve(Yielded.batch((group) => later(group.length < 2, 3))),
      ),
    ).toArray();
    expect(sorted(groups.flat())).toEqual(source);
  });
});

describe("what a block asks of the runner", () => {
  test("READ while there is room, then RESOLVE until less is in work", async () => {
    const trace: string[] = [];
    const wait = (n: number) => later(n, n);
    const result = Yielded(
      [30, 10, 50, 70, 90],
      traced(
        trace,
        "block",
        Yielded.concurrent(
          2,
          Yielded.resolve(Yielded.map(wait)),
          Yielded.filter((n) => n !== 10),
          // The block awaits this one too, without a word to the runner.
          Yielded.resolve(Yielded.map((n) => later(n))),
        ),
      ),
      Yielded.take(2),
    ).toArray();
    expect(await result).toEqual([30, 50]);
    expect(trace).toEqual([
      "block TAP",
      "block READ", // 30
      "block READ", // 10
      "block RESOLVE", // until 10 is left out
      "block READ", // 50
      "block RESOLVE", // until 30 is ready
      "block WRITE",
      "block READ", // 70
      "block RESOLVE", // until 50 is ready
      "block WRITE",
    ]);
  });

  test("WRITE before anything else, while an item is ready", async () => {
    const trace: string[] = [];
    const gate = later(undefined, 5);
    const result = Yielded(
      [1, 2, 3, 4, 5],
      traced(
        trace,
        "block",
        Yielded.concurrent(
          2,
          Yielded.resolve(
            // 1 and 2 are ready at once, and the others later.
            Yielded.map((n: number) =>
              n > 2 ? later(n, n) : gate.then(() => n),
            ),
          ),
        ),
      ),
      Yielded.take(3),
    ).toArray();
    expect(await result).toEqual([1, 2, 3]);
    expect(trace).toEqual([
      "block TAP",
      "block READ",
      "block READ",
      "block RESOLVE",
      "block WRITE",
      "block WRITE",
      "block READ",
      "block READ",
      "block RESOLVE",
      "block WRITE",
    ]);
  });
});

describe("an error inside concurrent", () => {
  const error = new Error("rejected");

  test("comes after the items that were ready before it", async () => {
    const gate = later(undefined, 5);
    const pipeline = Yielded(
      [1, 2],
      Yielded.concurrent(
        2,
        Yielded.resolve(
          Yielded.map(async (n: number) => {
            await gate;
            if (n === 2) throw error;
            return n;
          }),
        ),
      ),
    );
    expect(await pipeline.next()).toEqual({ done: false, value: 1 });
    await expect(pipeline.next()).rejects.toBe(error);
  });

  test("rejects the resolver, closes the source and starts nothing more", async () => {
    const { source, log } = tracked();
    const started: number[] = [];
    const result = Yielded(
      source,
      Yielded.concurrent(
        2,
        Yielded.resolve(
          Yielded.map((n) => {
            started.push(n);
            return n === 2 ? Promise.reject(error) : later(n, 20);
          }),
        ),
      ),
    ).toArray();
    await expect(result).rejects.toBe(error);
    expect(log.closed).toBe(true);
    await later(undefined, 40);
    expect(started).toEqual([1, 2]);
  });

  test("a source that fails isn't taken for one that ended", async () => {
    const groups: number[][] = [];
    const failing = (function* () {
      yield 1;
      throw error;
    })();
    const result = Yielded(
      failing,
      Yielded.concurrent(
        2,
        Yielded.concurrent(
          2,
          Yielded.batch(() => true),
          Yielded.tap((group) => groups.push(group)),
        ),
      ),
    ).toArray();
    await expect(result).rejects.toBe(error);
    expect(groups).toEqual([]);
  });

  test("leaves no rejection unhandled when several fail", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      const result = Yielded(
        [1, 2, 3],
        Yielded.concurrent(
          3,
          Yielded.resolve(
            Yielded.map((n) => later(n, n).then(() => Promise.reject(error))),
          ),
        ),
      ).toArray();
      await expect(result).rejects.toBe(error);
      await later(undefined, 20);
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  test("a callback that throws rejects the resolver and closes the source", async () => {
    const { source, log } = tracked();
    const result = Yielded(
      source,
      Yielded.concurrent(
        2,
        Yielded.resolve(Yielded.map((n) => later(n))),
        Yielded.map((n) => {
          if (n === 2) throw error;
          return n;
        }),
      ),
    ).toArray();
    await expect(result).rejects.toBe(error);
    expect(log.closed).toBe(true);
  });
});
