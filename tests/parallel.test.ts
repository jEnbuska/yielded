import { describe, expect, test } from "vitest";
import { Yielded } from "../src/index.ts";
import { later, tracked } from "./utils.ts";

// Yielded.parallel(count, …operators): each Yielded.await() inside it has up
// to `count` items in flight at once and gives each on as it settles.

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

describe("an await inside parallel", () => {
  test("gives each item as it settles, not in the source's order", async () => {
    const { mapper } = slow((n) => n);
    const result = Yielded(
      [30, 10, 20],
      Yielded.parallel(3, Yielded.map(mapper), Yielded.await()),
    ).toArray();
    expect(await result).toEqual([10, 20, 30]);
  });

  test("has up to `count` items in flight at once", async () => {
    const { mapper, log } = slow();
    const result = Yielded(
      [1, 2, 3, 4, 5, 6, 7],
      Yielded.parallel(3, Yielded.map(mapper), Yielded.await()),
    ).toArray();
    expect((await result).toSorted()).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(log.most).toBe(3);
  });

  test("starts the next item as soon as one settles", async () => {
    const { mapper, log } = slow((n) => (n === 1 ? 40 : 5));
    const result = Yielded(
      [1, 2, 3, 4],
      Yielded.parallel(2, Yielded.map(mapper), Yielded.await()),
    ).toArray();
    expect(await result).toEqual([2, 3, 4, 1]);
    expect(log.most).toBe(2);
  });

  test("outside parallel, an await has one item in flight, in order", async () => {
    const { mapper, log } = slow((n) => 10 - n);
    const result = Yielded(
      [1, 2, 3],
      Yielded.map(mapper),
      Yielded.await(),
    ).toArray();
    expect(await result).toEqual([1, 2, 3]);
    expect(log.most).toBe(1);
  });

  test("reads the source no more than `count` items ahead", async () => {
    const { source, log } = tracked();
    const { mapper } = slow();
    const result = Yielded(
      source,
      Yielded.parallel(3, Yielded.map(mapper), Yielded.await()),
      Yielded.take(1),
    ).toArray();
    expect(await result).toEqual([1]);
    expect(log).toEqual({ reads: 3, closed: true });
  });

  test("every await in the block has its own `count`", async () => {
    const first = slow();
    const second = slow((n) => 20 - n);
    const result = Yielded(
      [1, 2, 3, 4, 5, 6],
      Yielded.parallel(
        2,
        Yielded.map(first.mapper),
        Yielded.await(),
        Yielded.filter((n) => n !== 3),
        Yielded.map(second.mapper),
        Yielded.await(),
      ),
    ).toArray();
    expect((await result).toSorted()).toEqual([1, 2, 4, 5, 6]);
    expect(first.log.most).toBe(2);
    expect(second.log.most).toBe(2);
  });

  test("an await after the block is one at a time again", async () => {
    const inside = slow();
    const after = slow();
    const result = Yielded(
      [1, 2, 3, 4],
      Yielded.parallel(4, Yielded.map(inside.mapper), Yielded.await()),
      Yielded.map(after.mapper),
      Yielded.await(),
    ).toArray();
    expect((await result).toSorted()).toEqual([1, 2, 3, 4]);
    expect(inside.log.most).toBe(4);
    expect(after.log.most).toBe(1);
  });

  test("a block inside a block uses its own count", async () => {
    const { mapper, log } = slow();
    const result = Yielded(
      [1, 2, 3, 4, 5, 6],
      Yielded.parallel(
        5,
        Yielded.parallel(2, Yielded.map(mapper), Yielded.await()),
      ),
    ).toArray();
    expect((await result).toSorted()).toEqual([1, 2, 3, 4, 5, 6]);
    expect(log.most).toBe(2);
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
      Yielded.parallel(3, Yielded.map(mapper), Yielded.await()),
    ).toArray();
    expect(await result).toEqual([10, 20, 30]);
    expect(log.most).toBe(3);
  });
});

describe("a parallel block", () => {
  test("makes the pipeline async, with or without an await inside it", async () => {
    const result = Yielded(
      [1, 2],
      Yielded.parallel(
        3,
        Yielded.map((n) => n * 2),
      ),
    ).toArray();
    expect(result).toBeInstanceOf(Promise);
    expect(await result).toEqual([2, 4]);
    expect(await Yielded([1, 2], Yielded.parallel(3)).toArray()).toEqual([
      1, 2,
    ]);
  });

  test("is one operator: the ones before it stay sync and are pulled by it", async () => {
    const { source, log } = tracked();
    const result = Yielded(
      source,
      Yielded.map((n) => n * 10),
      Yielded.parallel(2, Yielded.map(later), Yielded.await()),
      Yielded.take(3),
    ).toArray();
    expect((await result).toSorted((a, b) => a - b)).toEqual([10, 20, 30]);
    expect(log.closed).toBe(true);
  });

  test("with take(0) after it, nothing is pulled from the source", async () => {
    const { source, log } = tracked();
    const result = Yielded(
      source,
      Yielded.parallel(3, Yielded.map(later), Yielded.await()),
      Yielded.take(0),
    ).toArray();
    expect(await result).toEqual([]);
    expect(log.reads).toBe(0);
  });

  test.each([0, -1, 1.5, 51, NaN])(
    "throws a RangeError for a count of %s",
    (count) => {
      expect(() => Yielded.parallel(count)).toThrow(RangeError);
    },
  );

  test("with a count of 1 keeps the source's order", async () => {
    const { mapper, log } = slow((n) => 10 - n);
    const result = Yielded(
      [1, 2, 3],
      Yielded.parallel(1, Yielded.map(mapper), Yielded.await()),
    ).toArray();
    expect(await result).toEqual([1, 2, 3]);
    expect(log.most).toBe(1);
  });
});

describe("an error inside parallel", () => {
  const error = new Error("rejected");

  test("rejects the resolver, closes the source and starts nothing more", async () => {
    const { source, log } = tracked();
    const started: number[] = [];
    const result = Yielded(
      source,
      Yielded.parallel(
        2,
        Yielded.map((n) => {
          started.push(n);
          return n === 2 ? Promise.reject(error) : later(n, 20);
        }),
        Yielded.await(),
      ),
    ).toArray();
    await expect(result).rejects.toBe(error);
    expect(log.closed).toBe(true);
    await later(undefined, 40);
    expect(started).toEqual([1, 2]);
  });

  test("a source that fails while nothing is read fails the next read", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      const pipeline = Yielded(
        (async function* () {
          yield 1;
          await later(undefined, 5);
          throw error;
        })(),
        Yielded.parallel(2, Yielded.await()),
      );
      expect(await pipeline.next()).toEqual({ done: false, value: 1 });
      // The block has pulled ahead, and the source fails with nobody reading.
      await later(undefined, 20);
      expect(unhandled).toEqual([]);
      await expect(pipeline.next()).rejects.toBe(error);
      expect(await pipeline.next()).toEqual({ done: true, value: undefined });
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  test("leaves no rejection unhandled when several fail", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      const result = Yielded(
        [1, 2, 3],
        Yielded.parallel(
          3,
          Yielded.map((n) => later(n, n).then(() => Promise.reject(error))),
          Yielded.await(),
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
      Yielded.parallel(
        2,
        Yielded.map((n) => later(n)),
        Yielded.await(),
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
