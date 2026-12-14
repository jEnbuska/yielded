import { describe, expect, test } from "vitest";
import {
  Yielded,
  type IYieldedHandleNext,
  type IYieldedOperator,
} from "../src/index.ts";
import { later, tracked, trackedAsync } from "./utils.ts";

// What the runner itself decides: what it reads, awaits and closes, what its
// source can be, where errors go, and what the pipeline it returns is.

describe("the source", () => {
  test("an iterable, an iterator and a string are read as they are", () => {
    expect(Yielded(new Set([1, 2])).toArray()).toEqual([1, 2]);
    expect(Yielded([1, 2][Symbol.iterator]()).toArray()).toEqual([1, 2]);
    expect(Yielded("ab").toArray()).toEqual(["a", "b"]);
    const plain = { items: [1, 2], next: () => plain.items.shift() };
    const iterator = {
      next: () =>
        plain.items.length > 0
          ? { done: false as const, value: plain.items.shift() as number }
          : { done: true as const, value: undefined },
    };
    expect(Yielded(iterator).toArray()).toEqual([1, 2]);
  });

  test("an async iterable gives an async pipeline", async () => {
    const { source } = trackedAsync([1, 2]);
    const result = Yielded(
      source,
      Yielded.map((n) => n * 2),
    ).toArray();
    expect(result).toBeInstanceOf(Promise);
    expect(await result).toEqual([2, 4]);
  });

  test("a Promise of a source gives an async pipeline over what it resolves to", async () => {
    expect(await Yielded(Promise.resolve([1, 2])).toArray()).toEqual([1, 2]);
    const { source } = trackedAsync(["a"]);
    expect(await Yielded(Promise.resolve(source)).toArray()).toEqual(["a"]);
  });

  test("a Promise that rejects, or resolves to no source, rejects the resolver", async () => {
    const error = new Error("source");
    await expect(Yielded(Promise.reject(error)).toArray()).rejects.toBe(error);
    const notASource = Promise.resolve(1) as unknown as Promise<number[]>;
    await expect(Yielded(notASource).toArray()).rejects.toThrow(TypeError);
  });

  test("anything else throws a TypeError when Yielded is called", () => {
    const pipeline = Yielded as unknown as (source: unknown) => unknown;
    expect(() => pipeline(1)).toThrow(TypeError);
    expect(() => pipeline(undefined)).toThrow("Yielded(source)");
  });

  test("an argument that isn't an operator throws a TypeError", () => {
    const pipeline = Yielded as unknown as (...args: unknown[]) => unknown;
    expect(() => pipeline([1], () => 1, Yielded.take(1))).toThrow(
      "operator 1 must be an operator",
    );
  });
});

describe("the runner reads only what the last operator needs", () => {
  test("nothing is read, and no callback called, before a resolver asks", () => {
    const { source, log } = tracked();
    const calls: number[] = [];
    const pipeline = Yielded(
      source,
      Yielded.map((n) => calls.push(n)),
    );
    expect(log.reads).toBe(0);
    expect(calls).toEqual([]);
    expect(pipeline.first()).toBe(1);
    expect(log.reads).toBe(1);
  });

  test("take(0) reads nothing", () => {
    const { source, log } = tracked();
    expect(Yielded(source, Yielded.take(0)).toArray()).toEqual([]);
    expect(log.reads).toBe(0);
  });

  test("take(2) reads two items and closes the source", () => {
    const { source, log } = tracked();
    expect(Yielded(source, Yielded.take(2)).toArray()).toEqual([1, 2]);
    expect(log).toEqual({ reads: 2, closed: true });
  });

  test("takeWhile reads up to the item that stops it and closes the source", () => {
    const { source, log } = tracked();
    const result = Yielded(
      source,
      Yielded.takeWhile((n) => n < 3),
    ).toArray();
    expect(result).toEqual([1, 2]);
    expect(log).toEqual({ reads: 3, closed: true });
  });

  test("an operator before the one that stops reads no further", () => {
    const { source, log } = tracked();
    const mapped: number[] = [];
    const result = Yielded(
      source,
      Yielded.map((n) => mapped.push(n)),
      Yielded.filter((n) => n % 2 === 0),
      Yielded.take(2),
    ).toArray();
    expect(result).toEqual([2, 4]);
    expect(mapped).toEqual([1, 2, 3, 4]);
    expect(log).toEqual({ reads: 4, closed: true });
  });

  test("after await, take(2) reads two items and closes the source", async () => {
    const { source, log } = tracked();
    const result = Yielded(
      source,
      Yielded.map((n) => later(n)),
      Yielded.await(),
      Yielded.take(2),
    ).toArray();
    expect(await result).toEqual([1, 2]);
    expect(log).toEqual({ reads: 2, closed: true });
  });

  test("flatMap gives its items one at a time, and a stop closes what it was reading", () => {
    const { source, log } = tracked();
    const inner = { closed: false };
    const thrice = function* (n: number) {
      try {
        yield n;
        yield n;
        yield n;
      } finally {
        inner.closed = true;
      }
    };
    const result = Yielded(source, Yielded.flatMap(thrice), Yielded.take(4));
    expect(result.toArray()).toEqual([1, 1, 1, 2]);
    expect(log).toEqual({ reads: 2, closed: true });
    expect(inner.closed).toBe(true);
  });

  test("dropLast holds its count back, so it reads that far ahead", () => {
    const { source, log } = tracked();
    const result = Yielded(source, Yielded.dropLast(2), Yielded.take(1));
    expect(result.toArray()).toEqual([1]);
    expect(log).toEqual({ reads: 3, closed: true });
  });
});

describe("only await awaits", () => {
  const double = (n: number) => later(n * 2);

  test("sync: a mapper's Promise is the item", () => {
    const result = Yielded([1, 2], Yielded.map(double)).toArray();
    expect(result).toEqual([expect.any(Promise), expect.any(Promise)]);
  });

  test("await after a map gives what its Promises resolve to, in order", async () => {
    const slowFirst = (n: number) => later(n, n === 1 ? 20 : 1);
    const result = Yielded(
      [1, 2, 3],
      Yielded.map(slowFirst),
      Yielded.await(),
    ).toArray();
    expect(await result).toEqual([1, 2, 3]);
  });

  test("await passes on an item that isn't a Promise", async () => {
    const result = Yielded([1, later(2), 3], Yielded.await()).toArray();
    expect(await result).toEqual([1, 2, 3]);
  });

  test("a map after await isn't awaited: its Promise is the item", async () => {
    const result = await Yielded(
      [1, 2],
      Yielded.await(),
      Yielded.map(double),
    ).toArray();
    expect(result).toEqual([expect.any(Promise), expect.any(Promise)]);
    expect(await Promise.all(result)).toEqual([2, 4]);
  });

  test("a filter's Promise is truthy, whatever it resolves to", () => {
    const result = Yielded(
      [1, 2],
      Yielded.filter(async () => false),
    ).toArray();
    expect(result).toEqual([1, 2]);
  });

  test("an async filter is written out as map, await, filter, map", async () => {
    const result = Yielded(
      [1, 2, 3, 4],
      Yielded.map(async (n) => [n, await later(n % 2 === 0)] as const),
      Yielded.await(),
      Yielded.filter(([, keep]) => keep),
      Yielded.map(([n]) => n),
    ).toArray();
    expect(await result).toEqual([2, 4]);
  });

  test("a resolver's callback isn't awaited either", async () => {
    const result = await Yielded([1, 2], Yielded.await()).reduce(
      async (acc, n) => (await acc) + n,
      Promise.resolve(0),
    );
    expect(result).toBe(3);
    const found = await Yielded([1, 2], Yielded.await()).find(
      async () => false,
    );
    expect(found).toBe(1);
  });
});

describe("errors reach the caller, and the source is closed", () => {
  const error = new Error("callback");
  const failAt =
    (at: number) =>
    <T>(item: T, index: number) => {
      if (index === at) throw error;
      return item;
    };

  test("a callback that throws, in a sync pipeline", () => {
    const { source, log } = tracked();
    const pipeline = Yielded(source, Yielded.map(failAt(1)));
    expect(() => pipeline.toArray()).toThrow(error);
    expect(log).toEqual({ reads: 2, closed: true });
    expect(pipeline.toArray()).toEqual([]);
  });

  test("a callback that throws, in an async pipeline", async () => {
    const { source, log } = trackedAsync();
    const pipeline = Yielded(source, Yielded.map(failAt(1)));
    await expect(pipeline.toArray()).rejects.toBe(error);
    expect(log).toEqual({ reads: 2, closed: true });
  });

  test("a Promise that rejects at await", async () => {
    const { source, log } = tracked();
    const pipeline = Yielded(
      source,
      Yielded.map((n) => (n === 2 ? Promise.reject(error) : later(n))),
      Yielded.await(),
    );
    await expect(pipeline.toArray()).rejects.toBe(error);
    expect(log).toEqual({ reads: 2, closed: true });
  });

  test("a source that throws: the error is the caller's, and operators are closed", () => {
    const operator = { closed: false };
    const closing = function* (): IYieldedOperator<number> {
      try {
        let next = yield { more: true, awaited: false };
        while (true) {
          next = yield { more: true, awaited: false, output: { value: next } };
        }
      } finally {
        operator.closed = true;
      }
    };
    const failing = (function* () {
      yield 1;
      throw error;
    })();
    expect(() => Yielded(failing, closing()).toArray()).toThrow(error);
    expect(operator.closed).toBe(true);
  });

  test("a falsy error is an error like any other", async () => {
    const throwUndefined = () => {
      throw undefined;
    };
    const sync = tracked();
    const failed = (() => {
      try {
        Yielded(sync.source, Yielded.map(throwUndefined)).toArray();
        return "returned";
      } catch (thrown) {
        return thrown;
      }
    })();
    expect(failed).toBeUndefined();
    expect(sync.log.closed).toBe(true);
    await expect(
      Yielded(
        [1],
        Yielded.map(() => Promise.reject(undefined)),
        Yielded.await(),
      ).toArray(),
    ).rejects.toBeUndefined();
  });
});

describe("an operator", () => {
  test("works in one pipeline only", () => {
    const double = Yielded.map((n: number) => n * 2);
    expect(Yielded([1, 2], double).toArray()).toEqual([2, 4]);
    expect(() => Yielded([1, 2], double)).toThrow(TypeError);
    expect(() => Yielded([1, 2], double)).toThrow("one pipeline only");
  });

  test("can be one of the caller's own: a generator in the same protocol", () => {
    /**
     * Gives each item twice, then the count of items at the end. An operator
     * that asks for the end with `end: true` also gets `Yielded.END`.
     */
    function* twiceThenCount(): Generator<
      IYieldedHandleNext<number>,
      void,
      number | typeof Yielded.END
    > {
      let seen = 0;
      const read = { more: true, awaited: false, end: true } as const;
      let next = yield read;
      while (next !== Yielded.END) {
        seen++;
        yield { more: false, awaited: false, output: { value: next } };
        yield { more: false, awaited: false, output: { value: next } };
        next = yield read;
      }
      yield { more: false, awaited: false, output: { value: seen } };
    }
    const operator = twiceThenCount() as IYieldedOperator<number>;
    expect(Yielded([7, 8], operator).toArray()).toEqual([7, 7, 8, 8, 2]);
  });

  test("can wait for a Promise, and gets back what it resolves to", async () => {
    const waited: unknown[] = [];
    /** Gives each item on once the Promise it waits for has resolved. */
    function* paused(): Generator<
      IYieldedHandleNext<number, true>,
      void,
      unknown
    > {
      let next = yield { more: true, awaited: true };
      while (true) {
        const wait = later(`waited for ${next}`);
        waited.push(yield { more: false, awaited: true, wait });
        const value = next as number;
        next = yield { more: true, awaited: true, output: { value } };
      }
    }
    const operator = paused() as IYieldedOperator<number, number, true>;
    const result = Yielded([1, 2], operator).toArray();
    expect(result).toBeInstanceOf(Promise);
    expect(await result).toEqual([1, 2]);
    expect(waited).toEqual(["waited for 1", "waited for 2"]);
  });

  test("that waits without saying awaited: true throws a TypeError", () => {
    function* waits(): IYieldedOperator<number> {
      yield { more: false, awaited: false, wait: later(1) };
    }
    const pipeline = Yielded([1], waits());
    expect(() => pipeline.toArray()).toThrow(TypeError);
  });
});

describe("a sync pipeline is its own iterator", () => {
  test("for…of and spreading read it", () => {
    const doubled = () =>
      Yielded(
        [1, 2],
        Yielded.map((n) => n * 2),
      );
    expect([...doubled()]).toEqual([2, 4]);
    const seen: number[] = [];
    for (const n of doubled()) seen.push(n);
    expect(seen).toEqual([2, 4]);
    const pipeline = doubled();
    expect(pipeline[Symbol.iterator]()).toBe(pipeline);
    expect(Iterator.from(pipeline)).toBe(pipeline);
  });

  test("next() gives one item at a time", () => {
    const pipeline = Yielded([1, 2]);
    expect(pipeline.next()).toEqual({ done: false, value: 1 });
    expect(pipeline.next()).toEqual({ done: false, value: 2 });
    expect(pipeline.next()).toEqual({ done: true, value: undefined });
  });

  test("return(), a break and disposing close the source", () => {
    const returned = tracked();
    const pipeline = Yielded(returned.source, Yielded.drop(0));
    pipeline.next();
    expect(pipeline.return()).toEqual({ done: true, value: undefined });
    expect(returned.log.closed).toBe(true);
    expect(pipeline.next()).toEqual({ done: true, value: undefined });

    const broken = tracked();
    for (const n of Yielded(broken.source, Yielded.drop(0))) {
      if (n === 2) break;
    }
    expect(broken.log).toEqual({ reads: 2, closed: true });

    const disposed = tracked();
    {
      using scoped = Yielded(disposed.source);
      scoped.next();
    }
    expect(disposed.log.closed).toBe(true);
  });
});

describe("an async pipeline is its own async iterator", () => {
  const doubled = () =>
    Yielded(
      [1, 2, 3],
      Yielded.map((n) => later(n * 2)),
      Yielded.await(),
    );

  test("for await…of reads it", async () => {
    const seen: number[] = [];
    for await (const n of doubled()) seen.push(n);
    expect(seen).toEqual([2, 4, 6]);
    const pipeline = doubled();
    expect(pipeline[Symbol.asyncIterator]()).toBe(pipeline);
  });

  test("next() calls made at once give the items in order", async () => {
    const pipeline = doubled();
    const results = await Promise.all([
      pipeline.next(),
      pipeline.next(),
      pipeline.next(),
      pipeline.next(),
    ]);
    expect(results).toEqual([
      { done: false, value: 2 },
      { done: false, value: 4 },
      { done: false, value: 6 },
      { done: true, value: undefined },
    ]);
  });

  test("return(), a break and disposing close the source", async () => {
    const returned = trackedAsync();
    const pipeline = Yielded(returned.source, Yielded.drop(0));
    await pipeline.next();
    expect(await pipeline.return()).toEqual({ done: true, value: undefined });
    expect(returned.log.closed).toBe(true);

    const broken = trackedAsync();
    for await (const n of Yielded(broken.source)) {
      if (n === 2) break;
    }
    expect(broken.log).toEqual({ reads: 2, closed: true });

    const disposed = trackedAsync();
    {
      await using scoped = Yielded(disposed.source);
      await scoped.next();
    }
    expect(disposed.log.closed).toBe(true);
  });
});
