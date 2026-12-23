import { describe, expect, test } from "vitest";
import {
  Yielded,
  type ICreateOperator,
  type IYieldedOperator,
} from "../src/index.ts";
import { later, traced, tracked, trackedAsync } from "./utils.ts";

// What the runner itself decides: what it reads, awaits and closes, what its
// source can be, where errors go, and what the pipeline it returns is.

describe("the source", () => {
  test("an iterable, an iterator and a string are read as they are", async () => {
    expect(await Yielded(new Set([1, 2])).toArray()).toEqual([1, 2]);
    expect(await Yielded([1, 2][Symbol.iterator]()).toArray()).toEqual([1, 2]);
    expect(await Yielded("ab").toArray()).toEqual(["a", "b"]);
    const plain = { items: [1, 2], next: () => plain.items.shift() };
    const iterator = {
      next: () =>
        plain.items.length > 0
          ? { done: false as const, value: plain.items.shift() as number }
          : { done: true as const, value: undefined },
    };
    expect(await Yielded(iterator).toArray()).toEqual([1, 2]);
  });

  test("a next() that doesn't answer with an object is a TypeError, as natively", async () => {
    const broken = () => {
      const answers: unknown[] = [5, { done: true }];
      return { next: () => answers.shift() as IteratorResult<number> };
    };
    expect(() => Iterator.from(broken()).toArray()).toThrow(TypeError);
    await expect(Yielded(broken()).toArray()).rejects.toThrow(TypeError);
  });

  test("an async next() that doesn't answer with an object is a TypeError", async () => {
    const answers: unknown[] = [5, { done: true }];
    const broken = {
      next: async () => answers.shift() as IteratorResult<number>,
      [Symbol.asyncIterator]() {
        return this;
      },
    };
    await expect(Yielded(broken).toArray()).rejects.toThrow(TypeError);
  });

  test("any object is an answer of next(): one with no value or no done too, as natively", async () => {
    const bare = () => {
      const answers = [{ value: 1 }, {}, { done: true }];
      return { next: () => answers.shift() as IteratorResult<number> };
    };
    expect(Iterator.from(bare()).toArray()).toEqual([1, undefined]);
    expect(await Yielded(bare()).toArray()).toEqual([1, undefined]);
  });

  test("an async iterable is read as it is", async () => {
    const { source } = trackedAsync([1, 2]);
    const result = Yielded(
      source,
      Yielded.map((n) => n * 2),
    ).toArray();
    expect(await result).toEqual([2, 4]);
  });

  test("a Promise of a source is not a source: it throws a TypeError when Yielded is called", () => {
    const pipeline = Yielded as unknown as (source: unknown) => unknown;
    const promised = Promise.resolve([1, 2]);
    expect(() => pipeline(promised)).toThrow(TypeError);
    expect(() => pipeline(promised)).toThrow("[object Promise]");
  });

  test("anything else throws a TypeError when Yielded is called", () => {
    const pipeline = Yielded as unknown as (source: unknown) => unknown;
    expect(() => pipeline(1)).toThrow(TypeError);
    expect(() => pipeline(undefined)).toThrow("Yielded(source)");
  });

  test("an argument that isn't an operator throws a TypeError", () => {
    const pipeline = Yielded as unknown as (...args: unknown[]) => unknown;
    expect(() => pipeline([1], "no", Yielded.take(1))).toThrow(
      "an operator must be a function",
    );
  });

  test("a function that is no operator rejects the first read with a TypeError", async () => {
    // Any function is taken for an operator, so it is found when it is called.
    const pipeline = Yielded as unknown as (...args: unknown[]) => {
      toArray: () => Promise<unknown>;
    };
    await expect(pipeline([1], () => 1).toArray()).rejects.toThrow(TypeError);
  });
});

describe("the runner reads only what the last operator needs", () => {
  test("nothing is read, and no callback called, before a resolver asks", async () => {
    const { source, log } = tracked();
    const calls: number[] = [];
    const pipeline = Yielded(
      source,
      Yielded.map((n) => calls.push(n)),
    );
    expect(log.reads).toBe(0);
    expect(calls).toEqual([]);
    expect(await pipeline.first()).toBe(1);
    expect(log.reads).toBe(1);
  });

  test("take(0) reads nothing", async () => {
    const { source, log } = tracked();
    expect(await Yielded(source, Yielded.take(0)).toArray()).toEqual([]);
    expect(log.reads).toBe(0);
  });

  test("take(0) returns the source all the same, once", async () => {
    const log = { reads: 0, returns: 0 };
    const source: IterableIterator<number> = {
      next: () => ({ done: false, value: ++log.reads }),
      return() {
        log.returns++;
        return { done: true, value: undefined };
      },
      [Symbol.iterator]() {
        return this;
      },
    };
    expect(await Yielded(source, Yielded.take(0)).toArray()).toEqual([]);
    expect(log).toEqual({ reads: 0, returns: 1 });
  });

  test.each([
    {},
    { concurrent: 3 },
    { concurrent: [3, "one-per-step"] },
    { concurrent: [3, "unordered"] },
  ] as const)(
    "take(0) opens the source, reads nothing and returns it, with %j",
    async (options) => {
      const log = { opens: 0, reads: 0, returns: 0 };
      const source: Iterable<number> = {
        [Symbol.iterator]() {
          log.opens++;
          return {
            next: () => ({ done: false, value: ++log.reads }),
            return() {
              log.returns++;
              return { done: true, value: undefined };
            },
          };
        },
      };
      const result = Yielded(
        source,
        Yielded.map((n) => n),
        Yielded.take(0),
        options,
      );
      expect(await result.toArray()).toEqual([]);
      expect(log).toEqual({ opens: 1, reads: 0, returns: 1 });
    },
  );

  test("take(0) waits for a source that takes its time to close", async () => {
    const log = { reads: 0, closed: false };
    const source: AsyncIterableIterator<number> = {
      next: async () => ({ done: false, value: ++log.reads }),
      async return() {
        await new Promise((resolve) => setTimeout(resolve, 20));
        log.closed = true;
        return { done: true, value: undefined };
      },
      [Symbol.asyncIterator]() {
        return this;
      },
    };
    expect(await Yielded(source, Yielded.take(0)).toArray()).toEqual([]);
    expect(log).toEqual({ reads: 0, closed: true });
  });

  test("a source with no items still lets an operator give something at the end", async () => {
    // The end needs no runner, but what this one gives then is an item
    // for the next operator, which is a call a runner makes.
    const total: ICreateOperator<number> = () => ({
      run: async function* () {
        let sum = 0;
        try {
          while (true) sum += yield { type: "READ" };
        } finally {
          yield { type: "WRITE", data: sum };
        }
      },
    });
    const none: number[] = [];
    expect(
      await Yielded(
        none,
        total,
        Yielded.map((n) => n + 1),
      ).toArray(),
    ).toEqual([1]);
    expect(
      await Yielded(
        none,
        Yielded.map((n) => n + 1),
      ).toArray(),
    ).toEqual([]);
  });

  test("a take(0) leaves no work: nothing is read", async () => {
    const { source, log } = tracked();
    const trace: string[] = [];
    const pipeline = Yielded(
      source,
      traced(
        trace,
        "map",
        Yielded.map((n: number) => n * 10),
      ),
      traced(trace, "take", Yielded.take<number>(0)),
      traced(
        trace,
        "after",
        Yielded.map((n: number) => n + 1),
      ),
    );
    expect(await pipeline.toArray()).toEqual([]);
    // Every operator is started at the first read, at once. The take
    // returns at once, so the others are closed where they ask for an item.
    expect(trace.toSorted()).toEqual(["after READ", "map READ", "take DONE"]);
    expect(log.reads).toBe(0);
  });

  test("take(2) reads two items and closes the source", async () => {
    const { source, log } = tracked();
    expect(await Yielded(source, Yielded.take(2)).toArray()).toEqual([1, 2]);
    expect(log).toEqual({ reads: 2, closed: true });
  });

  test("one value goes down the pipeline at a time", async () => {
    const { source, log } = tracked();
    const trace: string[] = [];
    const pipeline = Yielded(
      source,
      traced(
        trace,
        "map",
        Yielded.map((n: number) => n * 10),
      ),
      traced(
        trace,
        "later",
        Yielded.map((n: number) => later(n)),
      ),
      traced(
        trace,
        "filter",
        Yielded.filter((n: number) => n === 20),
      ),
      traced(trace, "take", Yielded.take<number>(1)),
    );
    // Nothing is started before the first read.
    expect(trace).toEqual([]);
    expect(await pipeline.toArray()).toEqual([20]);
    expect(trace).toEqual([
      // Each starts with the first read, all at once, and asks for an item.
      "map READ",
      "later READ",
      "filter READ",
      "take READ",
      // 1, which the filter leaves out, so it asks for another. `later`
      // awaits its Promise itself, and so does the filter its answer:
      // neither is a message.
      "map WRITE",
      "later WRITE",
      "filter READ",
      // Nothing went on when its item was taken: each is asked only now,
      // by the one after it, as a native helper asks the one before it.
      "later READ",
      "map READ",
      // 2, which the filter gives on
      "map WRITE",
      "later WRITE",
      "filter WRITE",
      "take WRITE",
      // The reader asks for a second item, and the take has enough: nobody
      // is asked again.
      "take DONE",
    ]);
    expect(log).toEqual({ reads: 2, closed: true });
  });

  test("after return() nothing is read", async () => {
    const { source, log } = tracked();
    const pipeline = Yielded(
      source,
      Yielded.map((n) => n),
    );
    await pipeline.return();
    expect(await pipeline.next()).toEqual({ done: true, value: undefined });
    expect(log.reads).toBe(0);
  });

  test("takeWhile reads up to the item that stops it and closes the source", async () => {
    const { source, log } = tracked();
    const result = await Yielded(
      source,
      Yielded.takeWhile((n) => n < 3),
    ).toArray();
    expect(result).toEqual([1, 2]);
    expect(log).toEqual({ reads: 3, closed: true });
  });

  test("an operator before the one that stops reads no further", async () => {
    const { source, log } = tracked();
    const mapped: number[] = [];
    const result = await Yielded(
      source,
      Yielded.map((n) => mapped.push(n)),
      Yielded.filter((n) => n % 2 === 0),
      Yielded.take(2),
    ).toArray();
    expect(result).toEqual([2, 4]);
    expect(mapped).toEqual([1, 2, 3, 4]);
    expect(log).toEqual({ reads: 4, closed: true });
  });

  test("after a map that gives Promises, take(2) reads two items and closes the source", async () => {
    const { source, log } = tracked();
    const result = Yielded(
      source,
      Yielded.map((n) => later(n)),
      Yielded.take(2),
    ).toArray();
    expect(await result).toEqual([1, 2]);
    expect(log).toEqual({ reads: 2, closed: true });
  });

  test("flatMap gives its items one at a time, and a stop closes what it was reading", async () => {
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
    expect(await result.toArray()).toEqual([1, 1, 1, 2]);
    expect(log).toEqual({ reads: 2, closed: true });
    expect(inner.closed).toBe(true);
  });

  test("flatMap closes an async generator it was reading when a step after it stops", async () => {
    const { source, log } = tracked();
    const inner = { closed: 0 };
    const thrice = async function* (n: number) {
      try {
        yield n;
        yield n;
        yield n;
      } finally {
        inner.closed++;
      }
    };
    const result = Yielded(source, Yielded.flatMap(thrice), Yielded.take(4));
    expect(await result.toArray()).toEqual([1, 1, 1, 2]);
    expect(log).toEqual({ reads: 2, closed: true });
    // The first one ended by itself, and the second was closed.
    expect(inner.closed).toBe(2);
  });

  test("dropLast holds its count back, so it reads that far ahead", async () => {
    const { source, log } = tracked();
    const result = Yielded(source, Yielded.dropLast(2), Yielded.take(1));
    expect(await result.toArray()).toEqual([1]);
    expect(log).toEqual({ reads: 3, closed: true });
  });
});

describe("a Promise is awaited before the next operator reads it", () => {
  const double = (n: number) => later(n * 2);

  test("a mapper's Promise gives what it resolves to", async () => {
    const result = await Yielded([1, 2], Yielded.map(double)).toArray();
    expect(result).toEqual([2, 4]);
  });

  test("a source's Promise gives what it resolves to, with and without operators", async () => {
    expect(await Yielded([later(1), 2]).toArray()).toEqual([1, 2]);
    const seen: unknown[] = [];
    const result = await Yielded(
      [later(1), later(2)],
      Yielded.tap((n) => seen.push(n)),
      Yielded.take(1),
    ).toArray();
    expect(result).toEqual([1]);
    expect(seen).toEqual([1]);
  });

  test("a source's Promise that rejects fails the pipeline, which closes the source", async () => {
    const error = new Error("item");
    const log = { closed: false };
    const source = (function* () {
      try {
        yield Promise.reject(error);
        yield 2;
      } finally {
        log.closed = true;
      }
    })();
    await expect(Yielded(source).toArray()).rejects.toBe(error);
    expect(log.closed).toBe(true);
  });

  test("a filter's Promise answers with what it resolves to", async () => {
    const result = await Yielded(
      [1, 2, 3],
      Yielded.filter(async (n) => n !== 2),
    ).toArray();
    expect(result).toEqual([1, 3]);
  });

  test("it awaits one item at a time, in order", async () => {
    const slowFirst = (n: number) => later(n, n === 1 ? 20 : 1);
    const result = Yielded([1, 2, 3], Yielded.map(slowFirst)).toArray();
    expect(await result).toEqual([1, 2, 3]);
  });

  test("each operator's Promise is awaited before the one after it", async () => {
    const result = await Yielded(
      [1, 2],
      Yielded.map(double),
      Yielded.map(double),
    ).toArray();
    expect(result).toEqual([4, 8]);
  });

  test("a resolver's callback isn't awaited, and its type refuses a Promise", async () => {
    const result = await Yielded([1, 2]).reduce(
      // @ts-expect-error a reducer that returns a Promise
      async (acc, n) => (await acc) + n,
      Promise.resolve(0),
    );
    expect(result).toBe(3);
    // @ts-expect-error a predicate that returns a Promise
    expect(await Yielded([1, 2]).find(async () => false)).toBe(1);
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

  test("a callback that throws, over a sync source", async () => {
    const { source, log } = tracked();
    const pipeline = Yielded(source, Yielded.map(failAt(1)));
    await expect(pipeline.toArray()).rejects.toBe(error);
    expect(log).toEqual({ reads: 2, closed: true });
    expect(await pipeline.toArray()).toEqual([]);
  });

  test("a callback that throws, over an async source", async () => {
    const { source, log } = trackedAsync();
    const pipeline = Yielded(source, Yielded.map(failAt(1)));
    await expect(pipeline.toArray()).rejects.toBe(error);
    expect(log).toEqual({ reads: 2, closed: true });
  });

  test.each([
    [{ concurrent: [3, "one-per-step"] }],
    [{ concurrent: 3 }],
    [{ concurrent: [3, "unordered"] }],
    [{ concurrent: [5, "unordered"] }],
  ] as const)(
    "the reader gets every item that is ready before a callback's error, with %j",
    async (options) => {
      const pipeline = Yielded(
        [1, 2],
        Yielded.flatMap((n) => [n, n + 100]),
        Yielded.map((n) =>
          n === 102
            ? later(n, 5).then(() => {
                throw error;
              })
            : n,
        ),
        Yielded.map((n) => n),
        options,
      );
      const seen: number[] = [];
      const reading = (async () => {
        for await (const item of pipeline) seen.push(item);
      })();
      await expect(reading).rejects.toBe(error);
      expect(seen.toSorted((a, b) => a - b)).toEqual([1, 2, 101]);
    },
  );

  test.each([
    [{}],
    [{ concurrent: [3, "one-per-step"] }],
    [{ concurrent: 3 }],
    [{ concurrent: [3, "unordered"] }],
  ] as const)(
    "a pipeline that has enough ends once its source is closed, with %j",
    async (options) => {
      const log: string[] = [];
      const source = (async function* () {
        try {
          for (let n = 1; ; n++) yield await later(n, 5);
        } finally {
          log.push("closed");
        }
      })();
      const pipeline = Yielded(
        source,
        Yielded.map((n) => n),
        Yielded.take(1),
        options,
      );
      await expect(pipeline.toArray()).resolves.toEqual([1]);
      expect(log).toEqual(["closed"]);
    },
  );

  describe("a source whose return() throws", () => {
    const closeError = new Error("return");
    const failing = () => ({
      next: () => ({ done: false as const, value: 1 }),
      return(): never {
        throw closeError;
      },
      [Symbol.iterator]() {
        return this;
      },
    });
    const fail = () => {
      throw error;
    };

    test.each([
      [{}],
      [{ concurrent: [3, "one-per-step"] }],
      [{ concurrent: 3 }],
      [{ concurrent: [3, "unordered"] }],
    ] as const)(
      "after a callback has thrown, the callback's error stays, with %j",
      async (options) => {
        const native = () => Iterator.from(failing()).map(fail).toArray();
        expect(native).toThrow(error);
        const pipeline = Yielded(failing(), Yielded.map(fail), options);
        await expect(pipeline.toArray()).rejects.toBe(error);
      },
    );

    test("after a callback has thrown, over an async source", async () => {
      const source = {
        next: async () => ({ done: false as const, value: 1 }),
        return: async (): Promise<never> => {
          throw closeError;
        },
        [Symbol.asyncIterator]() {
          return this;
        },
      };
      const pipeline = Yielded(source, Yielded.map(fail));
      await expect(pipeline.toArray()).rejects.toBe(error);
    });

    test.each([
      [{}],
      [{ concurrent: [3, "one-per-step"] }],
      [{ concurrent: 3 }],
      [{ concurrent: [3, "unordered"] }],
    ] as const)(
      "after an operator has thrown at its start, the operator's error stays, with %j",
      async (options) => {
        const refusing = () => ({
          run: async function* (): IYieldedOperator<number> {
            fail();
            yield { type: "READ" };
          },
        });
        const pipeline = Yielded(failing(), refusing, options);
        await expect(pipeline.toArray()).rejects.toBe(error);
      },
    );

    test("when an operator needs no item at all, that error is the caller's", async () => {
      const native = () => Iterator.from(failing()).take(0).toArray();
      expect(native).toThrow(closeError);
      const pipeline = Yielded(failing(), Yielded.take(0));
      await expect(pipeline.toArray()).rejects.toBe(closeError);
    });

    describe.each([
      [{}],
      [{ concurrent: [3, "one-per-step"] }],
      [{ concurrent: 3 }],
      [{ concurrent: [3, "unordered"] }],
    ] as const)("after a step has had enough, with %j", (options) => {
      test("a callback that throws on its last item is the caller's error", async () => {
        const native = () =>
          Iterator.from(failing()).take(1).map(fail).toArray();
        expect(native).toThrow(error);
        const pipeline = Yielded(
          failing(),
          Yielded.take(1),
          Yielded.map(fail),
          options,
        );
        await expect(pipeline.toArray()).rejects.toBe(error);
      });

      test("a callback that rejects later on its last item is the caller's error", async () => {
        const pipeline = Yielded(
          failing(),
          Yielded.take(1),
          Yielded.map(() => later(undefined, 5).then(fail)),
          options,
        );
        await expect(pipeline.toArray()).rejects.toBe(error);
      });

      test("the reader gets the last item before that error", async () => {
        const pipeline = Yielded(
          failing(),
          Yielded.take(1),
          Yielded.map((n) => later(n * 10, 5)),
          options,
        );
        const seen: number[] = [];
        const reading = (async () => {
          for await (const item of pipeline) seen.push(item);
        })();
        await expect(reading).rejects.toBe(closeError);
        expect(seen).toEqual([10]);
      });

      test("no end is told after it: an operator that holds items gives none", async () => {
        const pipeline = Yielded(
          failing(),
          Yielded.take(2),
          Yielded.batch(() => true),
          options,
        );
        const seen: number[][] = [];
        const reading = (async () => {
          for await (const group of pipeline) seen.push(group);
        })();
        await expect(reading).rejects.toBe(closeError);
        expect(seen).toEqual([]);
      });
    });

    test.each([
      [{ concurrent: [2, "one-per-step"] }],
      [{ concurrent: 2 }],
      [{ concurrent: [2, "unordered"] }],
      [{ concurrent: [5, "unordered"] }],
    ] as const)(
      "the reader gets every item that is ready before that error, with %j",
      async (options) => {
        const pipeline = Yielded(
          failing(),
          Yielded.take(2),
          Yielded.flatMap((n) => [n, n + 100]),
          Yielded.map((n) => n),
          options,
        );
        const seen: number[] = [];
        const reading = (async () => {
          for await (const item of pipeline) seen.push(item);
        })();
        await expect(reading).rejects.toBe(closeError);
        expect(seen.toSorted((a, b) => a - b)).toEqual([1, 1, 101, 101]);
      },
    );

    describe.each([
      [{}],
      [{ concurrent: [3, "one-per-step"] }],
      [{ concurrent: 3 }],
      [{ concurrent: [3, "unordered"] }],
    ] as const)("while the next item is being read, with %j", (options) => {
      const counting = () => {
        let count = 0;
        return {
          next: () => ({ done: false as const, value: ++count }),
          return(): never {
            throw closeError;
          },
          [Symbol.iterator]() {
            return this;
          },
        };
      };
      const slow = () => {
        let count = 0;
        return {
          next: () => later({ done: false as const, value: ++count }, 5),
          return: (): Promise<never> => Promise.reject(closeError),
          [Symbol.asyncIterator]() {
            return this;
          },
        };
      };

      test("a step that has enough gives that error, as natively", async () => {
        const native = () =>
          Iterator.from(counting())
            .map((n) => n)
            .take(1)
            .toArray();
        expect(native).toThrow(closeError);
        const pipeline = Yielded(
          counting(),
          Yielded.map((n) => n),
          Yielded.take(1),
          options,
        );
        await expect(pipeline.toArray()).rejects.toBe(closeError);
      });

      test("a step that has enough gives that error, over an async source", async () => {
        const pipeline = Yielded(
          slow(),
          Yielded.map((n) => n),
          Yielded.take(1),
          options,
        );
        await expect(pipeline.toArray()).rejects.toBe(closeError);
      });

      test("a resolver that leaves early gives that error, as natively", async () => {
        const native = () => Iterator.from(counting()).find((n) => n === 2);
        expect(native).toThrow(closeError);
        const found = Yielded(counting(), options).find((n) => n === 2);
        await expect(found).rejects.toBe(closeError);
      });

      test("a resolver that leaves early gives that error, over an async source", async () => {
        const found = Yielded(slow(), options).find((n) => n === 2);
        await expect(found).rejects.toBe(closeError);
      });

      test("a callback's error stays, over an async source", async () => {
        const pipeline = Yielded(
          slow(),
          Yielded.map((n) => (n === 2 ? fail() : n)),
          options,
        );
        await expect(pipeline.toArray()).rejects.toBe(error);
      });
    });

    test.each([
      [{}],
      [{ concurrent: [3, "one-per-step"] }],
      [{ concurrent: 3 }],
      [{ concurrent: [3, "unordered"] }],
    ] as const)(
      "a step further down that has enough too doesn't hide that error, with %j",
      async (options) => {
        const native = () =>
          Iterator.from(failing()).take(5).drop(1).take(3).toArray();
        expect(native).toThrow(closeError);
        const pipeline = Yielded(
          failing(),
          Yielded.take(5),
          Yielded.dropLast(1),
          Yielded.take(3),
          options,
        );
        await expect(pipeline.toArray()).rejects.toBe(closeError);
      },
    );

    test("when the pipeline ends by itself, that error is the caller's", async () => {
      const native = () => Iterator.from(failing()).take(1).toArray();
      expect(native).toThrow(closeError);
      const pipeline = Yielded(failing(), Yielded.take(1));
      await expect(pipeline.toArray()).rejects.toBe(closeError);
    });
  });

  test("a Promise that rejects where an operator writes it", async () => {
    const { source, log } = tracked();
    const pipeline = Yielded(
      source,
      Yielded.map((n) => (n === 2 ? Promise.reject(error) : later(n))),
    );
    await expect(pipeline.toArray()).rejects.toBe(error);
    expect(log).toEqual({ reads: 2, closed: true });
  });

  test("a source that throws: the error is the caller's, and operators are closed", async () => {
    const operator = { closed: false };
    const closing = () => ({
      run: async function* (): IYieldedOperator<number> {
        try {
          while (true) {
            const data = yield { type: "READ" };
            yield { type: "WRITE", data };
          }
        } finally {
          operator.closed = true;
        }
      },
    });
    const failing = (function* () {
      yield 1;
      throw error;
    })();
    await expect(Yielded(failing, closing).toArray()).rejects.toBe(error);
    expect(operator.closed).toBe(true);
  });

  test("a falsy error is an error like any other", async () => {
    const throwUndefined = () => {
      throw undefined;
    };
    const { source, log } = tracked();
    const pipeline = Yielded(source, Yielded.map(throwUndefined));
    await expect(pipeline.toArray()).rejects.toBeUndefined();
    expect(log.closed).toBe(true);
    await expect(
      Yielded(
        [1],
        Yielded.map(() => Promise.reject(undefined)),
      ).toArray(),
    ).rejects.toBeUndefined();
  });
});

describe("an operator", () => {
  test("can run in more than one pipeline, each from the start", async () => {
    const firstTwo = Yielded.take<number>(2);
    expect(await Yielded([1, 2, 3], firstTwo).toArray()).toEqual([1, 2]);
    expect(await Yielded([4, 5, 6], firstTwo).toArray()).toEqual([4, 5]);
    expect(await Yielded([7, 8, 9], firstTwo, firstTwo).toArray()).toEqual([
      7, 8,
    ]);
  });

  test("passed already called throws a TypeError, also as the last argument", () => {
    const pipeline = Yielded as unknown as (...args: unknown[]) => unknown;
    const called = Yielded.map((n: number) => n)().run();
    expect(() => pipeline([1], called)).toThrow(TypeError);
    expect(() => pipeline([1], called, Yielded.take(1))).toThrow(TypeError);
  });

  test("can be one of the caller's own: it reads and writes", async () => {
    const twice = () => ({
      run: async function* (): IYieldedOperator<number> {
        while (true) {
          const data = yield { type: "READ" };
          yield { type: "WRITE", data };
          yield { type: "WRITE", data };
        }
      },
    });
    expect(await Yielded([7, 8], twice).toArray()).toEqual([7, 7, 8, 8]);
  });

  test("gives what it holds when the source ends", async () => {
    const yielded = () => ({
      run: async function* (): IYieldedOperator<number> {
        const held: number[] = [];
        try {
          while (true) held.push(yield { type: "READ" });
        } finally {
          for (const data of held.toReversed()) yield { type: "WRITE", data };
        }
      },
    });
    const plusOne = () => Yielded.map((n: number) => n + 1);
    expect(await Yielded([1, 2], yielded, plusOne()).toArray()).toEqual([3, 2]);
    expect(await Yielded([1, 2], yielded, plusOne()).toArray()).toEqual([3, 2]);
  });

  test("is closed, and gives nothing more, when a later one stops", async () => {
    const log = { closed: false };
    const holding = () => ({
      run: async function* (): IYieldedOperator<number> {
        try {
          while (true) {
            yield { type: "WRITE", data: yield { type: "READ" } };
          }
        } finally {
          yield { type: "WRITE", data: -1 };
          log.closed = true;
        }
      },
    });
    const stopped = Yielded([1, 2, 3], holding, Yielded.take(1));
    expect(await stopped.toArray()).toEqual([1]);
    // The generator is returned at that last WRITE, so it goes no further.
    expect(log.closed).toBe(false);
  });

  test("can await a Promise of its own", async () => {
    const waited: unknown[] = [];
    const paused = () => ({
      run: async function* (): IYieldedOperator<number> {
        while (true) {
          const data = yield { type: "READ" };
          waited.push(await later(`for ${data}`));
          yield { type: "WRITE", data };
        }
      },
    });
    expect(await Yielded([1, 2], paused).toArray()).toEqual([1, 2]);
    expect(waited).toEqual(["for 1", "for 2"]);
  });

  test("a Promise it WRITEs is what the next operator reads: an operator awaits what it writes itself", async () => {
    const promised = () => ({
      run: async function* (): IYieldedOperator<number, Promise<number>> {
        while (true) {
          const data = yield { type: "READ" };
          yield { type: "WRITE", data: later(data * 2) };
        }
      },
    });
    const seen: unknown[] = [];
    const result = Yielded(
      [1, 2],
      promised,
      Yielded.tap((n) => seen.push(n)),
    );
    // The reader gets no Promise: the pipeline is an async iterator.
    expect(await result.toArray()).toEqual([2, 4]);
    expect(seen.map((item) => item instanceof Promise)).toEqual([true, true]);
    expect(await Promise.all(seen)).toEqual([2, 4]);
  });

  test("that writes first runs nothing before the pipeline is read", async () => {
    const prepend = () => ({
      run: async function* (): IYieldedOperator<number> {
        yield { type: "WRITE", data: 0 };
        while (true) yield { type: "WRITE", data: yield { type: "READ" } };
      },
    });
    const seen: number[] = [];
    const tap = () => Yielded.tap((n: number) => seen.push(n));
    const pipeline = Yielded(
      [1], // One copy: each runner of an "unordered" one would write its own 0.
      Yielded.compose(prepend, tap()),
      { concurrent: [2, "one-per-step"] },
    );
    expect(seen).toEqual([]);
    expect(await pipeline.toArray()).toEqual([0, 1]);
    expect(seen).toEqual([0, 1]);
  });

  test("that yields no message of the protocol rejects with a TypeError", async () => {
    const wrong = (() => ({
      run: async function* () {
        yield { type: "NEXT" };
      },
    })) as unknown as ICreateOperator<number>;
    const message = 'READ or WRITE message, but got "NEXT"';
    await expect(Yielded([1], wrong).toArray()).rejects.toThrow(message);
    await expect(
      Yielded([1], Yielded.compose(wrong), {
        concurrent: [2, "unordered"],
      }).toArray(),
    ).rejects.toThrow(message);
  });

  test("that yields nothing rejects with a TypeError: only returning finishes it", async () => {
    const closed: string[] = [];
    const bare = (name: string) =>
      (() => ({
        run: async function* (): AsyncGenerator<unknown, void, number> {
          try {
            yield { type: "WRITE", data: yield { type: "READ" } };
            yield;
          } finally {
            closed.push(name);
          }
        },
      })) as unknown as ICreateOperator<number>;
    const message = "READ or WRITE message, but got undefined";
    const { source, log } = tracked();
    const alone = Yielded(source, bare("alone"));
    expect(await alone.next()).toEqual({ done: false, value: 1 });
    await expect(alone.next()).rejects.toThrow(message);
    expect(log).toEqual({ reads: 1, closed: true });
    await expect(
      Yielded([1], Yielded.compose(bare("concurrent")), {
        concurrent: [2, "unordered"],
      }).toArray(),
    ).rejects.toThrow(message);
    // Each runner of the "unordered" one that had started has its own copy.
    expect(new Set(closed)).toEqual(new Set(["alone", "concurrent"]));
  });
});

describe("a pipeline is its own async iterator", () => {
  const doubled = () =>
    Yielded(
      [1, 2, 3],
      Yielded.map((n) => later(n * 2)),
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

  describe("return() on a pipeline that was never read", () => {
    const double = (n: number) => n * 2;
    const counted = (close: () => void = () => {}) => {
      const log = { reads: 0, closes: 0 };
      const source: IterableIterator<number, undefined> = {
        next: () => ({ done: false as const, value: ++log.reads }),
        return: () => {
          log.closes++;
          close();
          return { done: true as const, value: undefined };
        },
        [Symbol.iterator]() {
          return this;
        },
      };
      return { source, log };
    };

    test("closes the source once, however many times it is called", async () => {
      const native = counted();
      const helper = Iterator.from(native.source).map(double);
      helper.return?.();
      helper.return?.();
      expect(native.log.closes).toBe(1);

      const { source, log } = counted();
      const pipeline = Yielded(source, Yielded.map(double));
      await pipeline.return();
      await pipeline.return();
      expect(log).toEqual({ reads: 0, closes: 1 });
    });

    test("closes the iterator that was made of an iterable", async () => {
      const made = (log: { closes: number }): Iterable<number> => ({
        [Symbol.iterator]: () => ({
          next: () => ({ done: false as const, value: 1 }),
          return: () => {
            log.closes++;
            return { done: true as const, value: undefined };
          },
        }),
      });
      const native = { closes: 0 };
      Iterator.from(made(native)).map(double).return?.();
      expect(native.closes).toBe(1);

      const log = { closes: 0 };
      await Yielded(made(log), Yielded.map(double)).return();
      expect(log.closes).toBe(1);
    });

    test("throws what the source's return() throws, once", async () => {
      const failed = new Error("close failed");
      const fail = () => {
        throw failed;
      };
      const native = counted(fail);
      const helper = Iterator.from(native.source).map(double);
      expect(() => helper.return?.()).toThrow(failed);
      expect(helper.return?.()).toEqual({ done: true, value: undefined });

      const { source, log } = counted(fail);
      const pipeline = Yielded(source, Yielded.map(double));
      await expect(pipeline.return()).rejects.toBe(failed);
      expect(await pipeline.return()).toEqual({ done: true, value: undefined });
      expect(await pipeline.next()).toEqual({ done: true, value: undefined });
      expect(log).toEqual({ reads: 0, closes: 1 });
    });

    test("waits for an async source to close", async () => {
      let closed = false;
      const source = {
        next: async () => ({ done: false as const, value: 1 }),
        return: async () => {
          await later(undefined, 10);
          closed = true;
          return { done: true as const, value: undefined };
        },
        [Symbol.asyncIterator]() {
          return this;
        },
      };
      await Yielded(source, Yielded.map(double)).return();
      expect(closed).toBe(true);
    });
  });
});
