import { describe, expect, test } from "vitest";
import {
  Yielded,
  type ICreateOperator,
  type IYieldedOperator,
} from "../src/index.ts";
import {
  later,
  noting,
  range,
  traced,
  tracked,
  trackedAsync,
} from "./utils.ts";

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

  test("a function that is no operator throws a TypeError when Yielded(…) is called", () => {
    // Any function is taken for an operator, so it is found when it is called.
    const untyped = Yielded as unknown as (...args: unknown[]) => unknown;
    const createPipeline = () => untyped([1], () => 1);
    expect(createPipeline).toThrow(TypeError);
  });
});

describe("the runner reads only what the last operator needs", () => {
  test("nothing is read, and no callback called, before a resolver asks", async () => {
    const { source, log } = tracked(range(Infinity));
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
    const { source, log } = tracked(range(Infinity));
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

  describe("take(0) opens the source, reads nothing and returns it", () => {
    const openCountingSource = () => {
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
      return { source, log };
    };

    test("one item at a time", async () => {
      const { source, log } = openCountingSource();
      const result = Yielded(
        source,
        Yielded.map((n) => n),
        Yielded.take(0),
      );
      expect(await result.toArray()).toEqual([]);
      expect(log).toEqual({ opens: 1, reads: 0, returns: 1 });
    });

    test("with concurrent 3 in one-per-step", async () => {
      const { source, log } = openCountingSource();
      const result = Yielded(
        source,
        Yielded.map((n) => n),
        Yielded.take(0),
        { concurrent: [3, "one-per-step"] },
      );
      expect(await result.toArray()).toEqual([]);
      expect(log).toEqual({ opens: 1, reads: 0, returns: 1 });
    });

    test("with concurrent 3 in many-per-step", async () => {
      const { source, log } = openCountingSource();
      const result = Yielded(
        source,
        Yielded.map((n) => n),
        Yielded.take(0),
        { concurrent: 3 },
      );
      expect(await result.toArray()).toEqual([]);
      expect(log).toEqual({ opens: 1, reads: 0, returns: 1 });
    });

    test("with concurrent 3 in unordered", async () => {
      const { source, log } = openCountingSource();
      const result = Yielded(
        source,
        Yielded.map((n) => n),
        Yielded.take(0),
        { concurrent: [3, "unordered"] },
      );
      expect(await result.toArray()).toEqual([]);
      expect(log).toEqual({ opens: 1, reads: 0, returns: 1 });
    });
  });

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
    const sumOperator: ICreateOperator<number> = () => ({
      run: async function* () {
        let sum = 0;
        try {
          while (true) sum += yield { type: "READ" };
        } finally {
          yield { type: "WRITE", data: sum };
        }
      },
    });
    const noItems: number[] = [];
    expect(
      await Yielded(
        noItems,
        sumOperator,
        Yielded.map((n) => n + 1),
      ).toArray(),
    ).toEqual([1]);
    expect(
      await Yielded(
        noItems,
        Yielded.map((n) => n + 1),
      ).toArray(),
    ).toEqual([]);
  });

  test("a take(0) leaves no work: nothing is read", async () => {
    const { source, log } = tracked(range(Infinity));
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
    const { source, log } = tracked(range(Infinity));
    expect(await Yielded(source, Yielded.take(2)).toArray()).toEqual([1, 2]);
    expect(log).toEqual({ reads: 2, closed: true });
  });

  test("one value goes down the pipeline at a time", async () => {
    const { source, log } = tracked(range(Infinity));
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
    const { source, log } = tracked(range(Infinity));
    const pipeline = Yielded(
      source,
      Yielded.map((n) => n),
    );
    await pipeline.return();
    expect(await pipeline.next()).toEqual({ done: true, value: undefined });
    expect(log.reads).toBe(0);
  });

  test("takeWhile reads up to the item that stops it and closes the source", async () => {
    const { source, log } = tracked(range(Infinity));
    const result = await Yielded(
      source,
      Yielded.takeWhile((n) => n < 3),
    ).toArray();
    expect(result).toEqual([1, 2]);
    expect(log).toEqual({ reads: 3, closed: true });
  });

  test("an operator before the one that stops reads no further", async () => {
    const { source, log } = tracked(range(Infinity));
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
    const { source, log } = tracked(range(Infinity));
    const result = Yielded(
      source,
      Yielded.map((n) => later(n)),
      Yielded.take(2),
    ).toArray();
    expect(await result).toEqual([1, 2]);
    expect(log).toEqual({ reads: 2, closed: true });
  });

  test("flatMap gives its items one at a time, and a stop closes what it was reading", async () => {
    const { source, log } = tracked(range(Infinity));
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
    const { source, log } = tracked(range(Infinity));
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
    const { source, log } = tracked(range(Infinity));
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
  const failAtIndex =
    (at: number) =>
    <T>(item: T, index: number) => {
      if (index === at) throw error;
      return item;
    };

  test("a callback that throws, over a sync source", async () => {
    const { source, log } = tracked(range(Infinity));
    const pipeline = Yielded(source, Yielded.map(failAtIndex(1)));
    await expect(pipeline.toArray()).rejects.toBe(error);
    expect(log).toEqual({ reads: 2, closed: true });
    await expect(pipeline.toArray()).rejects.toThrow(TypeError); // it was read already
  });

  test("a callback that throws, over an async source", async () => {
    const { source, log } = trackedAsync(range(Infinity));
    const pipeline = Yielded(source, Yielded.map(failAtIndex(1)));
    await expect(pipeline.toArray()).rejects.toBe(error);
    expect(log).toEqual({ reads: 2, closed: true });
  });

  describe("an operator that fails before any item is read", () => {
    const countedIncrementSource = () => {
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
      return { source, log };
    };
    const fail = () => {
      throw error;
    };
    const throwsInItsGenerator = () => ({
      run: async function* (): IYieldedOperator<number> {
        fail();
        yield { type: "READ" };
      },
    });
    const throwsWhenCalled = (): { run: () => IYieldedOperator<number> } =>
      fail();

    describe("one that throws at the start of its generator has the source returned", () => {
      test("one item at a time", async () => {
        const { source, log } = countedIncrementSource();
        const pipeline = Yielded(source, throwsInItsGenerator);
        await expect(pipeline.toArray()).rejects.toBe(error);
        expect(log).toEqual({ reads: 0, returns: 1 });
      });

      test("with concurrent 3 in one-per-step", async () => {
        const { source, log } = countedIncrementSource();
        const pipeline = Yielded(source, throwsInItsGenerator, {
          concurrent: [3, "one-per-step"],
        });
        await expect(pipeline.toArray()).rejects.toBe(error);
        expect(log).toEqual({ reads: 0, returns: 1 });
      });

      test("with concurrent 3 in many-per-step", async () => {
        const { source, log } = countedIncrementSource();
        const pipeline = Yielded(source, throwsInItsGenerator, {
          concurrent: 3,
        });
        await expect(pipeline.toArray()).rejects.toBe(error);
        expect(log).toEqual({ reads: 0, returns: 1 });
      });

      test("with concurrent 3 in unordered", async () => {
        const { source, log } = countedIncrementSource();
        const pipeline = Yielded(source, throwsInItsGenerator, {
          concurrent: [3, "unordered"],
        });
        await expect(pipeline.toArray()).rejects.toBe(error);
        expect(log).toEqual({ reads: 0, returns: 1 });
      });
    });

    describe("one that throws when it is called is thrown by Yielded(…) itself, and the source is not touched", () => {
      test("one item at a time", async () => {
        const { source, log } = countedIncrementSource();
        const createPipeline = () => Yielded(source, throwsWhenCalled);
        expect(createPipeline).toThrow(error);
        expect(log).toEqual({ reads: 0, returns: 0 });
      });

      test("with concurrent 3 in one-per-step", async () => {
        const { source, log } = countedIncrementSource();
        const createPipeline = () =>
          Yielded(source, throwsWhenCalled, {
            concurrent: [3, "one-per-step"],
          });
        expect(createPipeline).toThrow(error);
        expect(log).toEqual({ reads: 0, returns: 0 });
      });

      test("with concurrent 3 in many-per-step", async () => {
        const { source, log } = countedIncrementSource();
        const createPipeline = () =>
          Yielded(source, throwsWhenCalled, { concurrent: 3 });
        expect(createPipeline).toThrow(error);
        expect(log).toEqual({ reads: 0, returns: 0 });
      });

      test("with concurrent 3 in unordered", async () => {
        const { source, log } = countedIncrementSource();
        const createPipeline = () =>
          Yielded(source, throwsWhenCalled, {
            concurrent: [3, "unordered"],
          });
        expect(createPipeline).toThrow(error);
        expect(log).toEqual({ reads: 0, returns: 0 });
      });
    });

    describe("one that says a maxConcurrent it can't have is a RangeError when Yielded(…) is called, and the source is not touched", () => {
      const passesOnWithMaxConcurrent =
        (maxConcurrent: number): ICreateOperator<number> =>
        () => ({
          maxConcurrent,
          run: async function* () {
            while (true) yield { type: "WRITE", data: yield { type: "READ" } };
          },
        });

      describe("maxConcurrent: 0", () => {
        test("one item at a time", async () => {
          const { source, log } = countedIncrementSource();
          const createPipeline = () =>
            Yielded(source, passesOnWithMaxConcurrent(0));
          expect(createPipeline).toThrow(RangeError);
          expect(log).toEqual({ reads: 0, returns: 0 });
        });

        test("with concurrent 3 in one-per-step", async () => {
          const { source, log } = countedIncrementSource();
          const createPipeline = () =>
            Yielded(source, passesOnWithMaxConcurrent(0), {
              concurrent: [3, "one-per-step"],
            });
          expect(createPipeline).toThrow(RangeError);
          expect(log).toEqual({ reads: 0, returns: 0 });
        });

        test("with concurrent 3 in many-per-step", async () => {
          const { source, log } = countedIncrementSource();
          const createPipeline = () =>
            Yielded(source, passesOnWithMaxConcurrent(0), {
              concurrent: 3,
            });
          expect(createPipeline).toThrow(RangeError);
          expect(log).toEqual({ reads: 0, returns: 0 });
        });

        test("with concurrent 3 in unordered", async () => {
          const { source, log } = countedIncrementSource();
          const createPipeline = () =>
            Yielded(source, passesOnWithMaxConcurrent(0), {
              concurrent: [3, "unordered"],
            });
          expect(createPipeline).toThrow(RangeError);
          expect(log).toEqual({ reads: 0, returns: 0 });
        });
      });

      describe("maxConcurrent: -1", () => {
        test("one item at a time", async () => {
          const { source, log } = countedIncrementSource();
          const createPipeline = () =>
            Yielded(source, passesOnWithMaxConcurrent(-1));
          expect(createPipeline).toThrow(RangeError);
          expect(log).toEqual({ reads: 0, returns: 0 });
        });

        test("with concurrent 3 in one-per-step", async () => {
          const { source, log } = countedIncrementSource();
          const createPipeline = () =>
            Yielded(source, passesOnWithMaxConcurrent(-1), {
              concurrent: [3, "one-per-step"],
            });
          expect(createPipeline).toThrow(RangeError);
          expect(log).toEqual({ reads: 0, returns: 0 });
        });

        test("with concurrent 3 in many-per-step", async () => {
          const { source, log } = countedIncrementSource();
          const createPipeline = () =>
            Yielded(source, passesOnWithMaxConcurrent(-1), {
              concurrent: 3,
            });
          expect(createPipeline).toThrow(RangeError);
          expect(log).toEqual({ reads: 0, returns: 0 });
        });

        test("with concurrent 3 in unordered", async () => {
          const { source, log } = countedIncrementSource();
          const createPipeline = () =>
            Yielded(source, passesOnWithMaxConcurrent(-1), {
              concurrent: [3, "unordered"],
            });
          expect(createPipeline).toThrow(RangeError);
          expect(log).toEqual({ reads: 0, returns: 0 });
        });
      });

      describe("maxConcurrent: NaN", () => {
        test("one item at a time", async () => {
          const { source, log } = countedIncrementSource();
          const createPipeline = () =>
            Yielded(source, passesOnWithMaxConcurrent(NaN));
          expect(createPipeline).toThrow(RangeError);
          expect(log).toEqual({ reads: 0, returns: 0 });
        });

        test("with concurrent 3 in one-per-step", async () => {
          const { source, log } = countedIncrementSource();
          const createPipeline = () =>
            Yielded(source, passesOnWithMaxConcurrent(NaN), {
              concurrent: [3, "one-per-step"],
            });
          expect(createPipeline).toThrow(RangeError);
          expect(log).toEqual({ reads: 0, returns: 0 });
        });

        test("with concurrent 3 in many-per-step", async () => {
          const { source, log } = countedIncrementSource();
          const createPipeline = () =>
            Yielded(source, passesOnWithMaxConcurrent(NaN), {
              concurrent: 3,
            });
          expect(createPipeline).toThrow(RangeError);
          expect(log).toEqual({ reads: 0, returns: 0 });
        });

        test("with concurrent 3 in unordered", async () => {
          const { source, log } = countedIncrementSource();
          const createPipeline = () =>
            Yielded(source, passesOnWithMaxConcurrent(NaN), {
              concurrent: [3, "unordered"],
            });
          expect(createPipeline).toThrow(RangeError);
          expect(log).toEqual({ reads: 0, returns: 0 });
        });
      });

      describe("maxConcurrent: 51, one more than a pipeline's concurrent can be", () => {
        test("one item at a time", async () => {
          const { source, log } = countedIncrementSource();
          const createPipeline = () =>
            Yielded(source, passesOnWithMaxConcurrent(51));
          expect(createPipeline).toThrow(RangeError);
          expect(log).toEqual({ reads: 0, returns: 0 });
        });

        test("with concurrent 3 in one-per-step", async () => {
          const { source, log } = countedIncrementSource();
          const createPipeline = () =>
            Yielded(source, passesOnWithMaxConcurrent(51), {
              concurrent: [3, "one-per-step"],
            });
          expect(createPipeline).toThrow(RangeError);
          expect(log).toEqual({ reads: 0, returns: 0 });
        });

        test("with concurrent 3 in many-per-step", async () => {
          const { source, log } = countedIncrementSource();
          const createPipeline = () =>
            Yielded(source, passesOnWithMaxConcurrent(51), {
              concurrent: 3,
            });
          expect(createPipeline).toThrow(RangeError);
          expect(log).toEqual({ reads: 0, returns: 0 });
        });

        test("with concurrent 3 in unordered", async () => {
          const { source, log } = countedIncrementSource();
          const createPipeline = () =>
            Yielded(source, passesOnWithMaxConcurrent(51), {
              concurrent: [3, "unordered"],
            });
          expect(createPipeline).toThrow(RangeError);
          expect(log).toEqual({ reads: 0, returns: 0 });
        });
      });

      describe("maxConcurrent: 1.5", () => {
        test("one item at a time", async () => {
          const { source, log } = countedIncrementSource();
          const createPipeline = () =>
            Yielded(source, passesOnWithMaxConcurrent(1.5));
          expect(createPipeline).toThrow(RangeError);
          expect(log).toEqual({ reads: 0, returns: 0 });
        });

        test("with concurrent 3 in one-per-step", async () => {
          const { source, log } = countedIncrementSource();
          const createPipeline = () =>
            Yielded(source, passesOnWithMaxConcurrent(1.5), {
              concurrent: [3, "one-per-step"],
            });
          expect(createPipeline).toThrow(RangeError);
          expect(log).toEqual({ reads: 0, returns: 0 });
        });

        test("with concurrent 3 in many-per-step", async () => {
          const { source, log } = countedIncrementSource();
          const createPipeline = () =>
            Yielded(source, passesOnWithMaxConcurrent(1.5), {
              concurrent: 3,
            });
          expect(createPipeline).toThrow(RangeError);
          expect(log).toEqual({ reads: 0, returns: 0 });
        });

        test("with concurrent 3 in unordered", async () => {
          const { source, log } = countedIncrementSource();
          const createPipeline = () =>
            Yielded(source, passesOnWithMaxConcurrent(1.5), {
              concurrent: [3, "unordered"],
            });
          expect(createPipeline).toThrow(RangeError);
          expect(log).toEqual({ reads: 0, returns: 0 });
        });
      });
    });
  });

  describe("the reader gets every item that is ready before a callback's error", () => {
    test("with concurrent 3 in one-per-step", async () => {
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
        { concurrent: [3, "one-per-step"] },
      );
      const seen: number[] = [];
      const reading = (async () => {
        for await (const item of pipeline) seen.push(item);
      })();
      await expect(reading).rejects.toBe(error);
      expect(seen.toSorted((a, b) => a - b)).toEqual([1, 2, 101]);
    });

    test("with concurrent 3 in many-per-step", async () => {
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
        { concurrent: 3 },
      );
      const seen: number[] = [];
      const reading = (async () => {
        for await (const item of pipeline) seen.push(item);
      })();
      await expect(reading).rejects.toBe(error);
      expect(seen.toSorted((a, b) => a - b)).toEqual([1, 2, 101]);
    });

    test("with concurrent 3 in unordered", async () => {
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
        { concurrent: [3, "unordered"] },
      );
      const seen: number[] = [];
      const reading = (async () => {
        for await (const item of pipeline) seen.push(item);
      })();
      await expect(reading).rejects.toBe(error);
      expect(seen.toSorted((a, b) => a - b)).toEqual([1, 2, 101]);
    });

    test("with concurrent 5 in unordered", async () => {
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
        { concurrent: [5, "unordered"] },
      );
      const seen: number[] = [];
      const reading = (async () => {
        for await (const item of pipeline) seen.push(item);
      })();
      await expect(reading).rejects.toBe(error);
      expect(seen.toSorted((a, b) => a - b)).toEqual([1, 2, 101]);
    });
  });

  describe("a pipeline that has enough ends once its source is closed", () => {
    test("one item at a time", async () => {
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
      );
      await expect(pipeline.toArray()).resolves.toEqual([1]);
      expect(log).toEqual(["closed"]);
    });

    test("with concurrent 3 in one-per-step", async () => {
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
        { concurrent: [3, "one-per-step"] },
      );
      await expect(pipeline.toArray()).resolves.toEqual([1]);
      expect(log).toEqual(["closed"]);
    });

    test("with concurrent 3 in many-per-step", async () => {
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
        { concurrent: 3 },
      );
      await expect(pipeline.toArray()).resolves.toEqual([1]);
      expect(log).toEqual(["closed"]);
    });

    test("with concurrent 3 in unordered", async () => {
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
        { concurrent: [3, "unordered"] },
      );
      await expect(pipeline.toArray()).resolves.toEqual([1]);
      expect(log).toEqual(["closed"]);
    });
  });

  describe("a source whose return() throws", () => {
    const closeError = new Error("return");
    const unclosableIncrementSource = () => {
      let n = 0;
      return {
        next: () => ({ done: false as const, value: ++n }), // 1, 2, 3 and so on
        return(): never {
          throw closeError;
        },
        [Symbol.iterator]() {
          return this;
        },
      };
    };
    const fail = () => {
      throw error;
    };
    const givenBeforeTheError = async <T>(pipeline: AsyncIterable<T>) => {
      const seen: T[] = [];
      const reading = (async () => {
        for await (const item of pipeline) seen.push(item);
      })();
      await expect(reading).rejects.toBe(closeError); // the source's error ends the reading
      return seen;
    };

    describe("after a callback has thrown, the callback's error stays", () => {
      test("one item at a time", async () => {
        const native = () =>
          Iterator.from(unclosableIncrementSource()).map(fail).toArray();
        expect(native).toThrow(error);
        const pipeline = Yielded(
          unclosableIncrementSource(),
          Yielded.map(fail),
        );
        await expect(pipeline.toArray()).rejects.toBe(error);
      });

      test("with concurrent 3 in one-per-step", async () => {
        const native = () =>
          Iterator.from(unclosableIncrementSource()).map(fail).toArray();
        expect(native).toThrow(error);
        const pipeline = Yielded(
          unclosableIncrementSource(),
          Yielded.map(fail),
          {
            concurrent: [3, "one-per-step"],
          },
        );
        await expect(pipeline.toArray()).rejects.toBe(error);
      });

      test("with concurrent 3 in many-per-step", async () => {
        const native = () =>
          Iterator.from(unclosableIncrementSource()).map(fail).toArray();
        expect(native).toThrow(error);
        const pipeline = Yielded(
          unclosableIncrementSource(),
          Yielded.map(fail),
          {
            concurrent: 3,
          },
        );
        await expect(pipeline.toArray()).rejects.toBe(error);
      });

      test("with concurrent 3 in unordered", async () => {
        const native = () =>
          Iterator.from(unclosableIncrementSource()).map(fail).toArray();
        expect(native).toThrow(error);
        const pipeline = Yielded(
          unclosableIncrementSource(),
          Yielded.map(fail),
          {
            concurrent: [3, "unordered"],
          },
        );
        await expect(pipeline.toArray()).rejects.toBe(error);
      });
    });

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

    describe("after an operator has thrown at its start, the operator's error stays", () => {
      test("one item at a time", async () => {
        const throwingOperator = () => ({
          run: async function* (): IYieldedOperator<number> {
            fail();
            yield { type: "READ" };
          },
        });
        const pipeline = Yielded(unclosableIncrementSource(), throwingOperator);
        await expect(pipeline.toArray()).rejects.toBe(error);
      });

      test("with concurrent 3 in one-per-step", async () => {
        const throwingOperator = () => ({
          run: async function* (): IYieldedOperator<number> {
            fail();
            yield { type: "READ" };
          },
        });
        const pipeline = Yielded(
          unclosableIncrementSource(),
          throwingOperator,
          {
            concurrent: [3, "one-per-step"],
          },
        );
        await expect(pipeline.toArray()).rejects.toBe(error);
      });

      test("with concurrent 3 in many-per-step", async () => {
        const throwingOperator = () => ({
          run: async function* (): IYieldedOperator<number> {
            fail();
            yield { type: "READ" };
          },
        });
        const pipeline = Yielded(
          unclosableIncrementSource(),
          throwingOperator,
          { concurrent: 3 },
        );
        await expect(pipeline.toArray()).rejects.toBe(error);
      });

      test("with concurrent 3 in unordered", async () => {
        const throwingOperator = () => ({
          run: async function* (): IYieldedOperator<number> {
            fail();
            yield { type: "READ" };
          },
        });
        const pipeline = Yielded(
          unclosableIncrementSource(),
          throwingOperator,
          {
            concurrent: [3, "unordered"],
          },
        );
        await expect(pipeline.toArray()).rejects.toBe(error);
      });
    });

    test("when an operator needs no item at all, that error is the caller's", async () => {
      const native = () =>
        Iterator.from(unclosableIncrementSource()).take(0).toArray();
      expect(native).toThrow(closeError);
      const pipeline = Yielded(unclosableIncrementSource(), Yielded.take(0));
      await expect(pipeline.toArray()).rejects.toBe(closeError);
    });

    describe("after a step has had enough", () => {
      describe("a callback that throws on its last item is the caller's error", () => {
        test("one item at a time", async () => {
          const native = () =>
            Iterator.from(unclosableIncrementSource())
              .take(1)
              .map(fail)
              .toArray();
          expect(native).toThrow(error);
          const pipeline = Yielded(
            unclosableIncrementSource(),
            Yielded.take(1),
            Yielded.map(fail),
          );
          await expect(pipeline.toArray()).rejects.toBe(error);
        });

        test("with concurrent 3 in one-per-step", async () => {
          const native = () =>
            Iterator.from(unclosableIncrementSource())
              .take(1)
              .map(fail)
              .toArray();
          expect(native).toThrow(error);
          const pipeline = Yielded(
            unclosableIncrementSource(),
            Yielded.take(1),
            Yielded.map(fail),
            { concurrent: [3, "one-per-step"] },
          );
          await expect(pipeline.toArray()).rejects.toBe(error);
        });

        test("with concurrent 3 in many-per-step", async () => {
          const native = () =>
            Iterator.from(unclosableIncrementSource())
              .take(1)
              .map(fail)
              .toArray();
          expect(native).toThrow(error);
          const pipeline = Yielded(
            unclosableIncrementSource(),
            Yielded.take(1),
            Yielded.map(fail),
            { concurrent: 3 },
          );
          await expect(pipeline.toArray()).rejects.toBe(error);
        });

        test("with concurrent 3 in unordered", async () => {
          const native = () =>
            Iterator.from(unclosableIncrementSource())
              .take(1)
              .map(fail)
              .toArray();
          expect(native).toThrow(error);
          const pipeline = Yielded(
            unclosableIncrementSource(),
            Yielded.take(1),
            Yielded.map(fail),
            { concurrent: [3, "unordered"] },
          );
          await expect(pipeline.toArray()).rejects.toBe(error);
        });
      });

      describe("of that error and a callback that rejects later on its last item, the first is the caller's", () => {
        test("one item at a time: the callback's error, for the source is closed only when the reader asks again", async () => {
          const pipeline = Yielded(
            unclosableIncrementSource(),
            Yielded.take(1),
            Yielded.map(() => later(undefined, 5).then(fail)),
          );
          await expect(pipeline.toArray()).rejects.toBe(error); // one item at a time closes the source when the reader asks again, after the callback
        });

        test("with concurrent 3 in one-per-step: the source's error", async () => {
          const pipeline = Yielded(
            unclosableIncrementSource(),
            Yielded.take(1),
            Yielded.map(() => later(undefined, 5).then(fail)),
            { concurrent: [3, "one-per-step"] },
          );
          await expect(pipeline.toArray()).rejects.toBe(closeError); // `take(1)` closes the source as soon as its item is taken
        });

        test("with concurrent 3 in many-per-step: the source's error", async () => {
          const pipeline = Yielded(
            unclosableIncrementSource(),
            Yielded.take(1),
            Yielded.map(() => later(undefined, 5).then(fail)),
            { concurrent: 3 },
          );
          await expect(pipeline.toArray()).rejects.toBe(closeError); // `take(1)` closes the source as soon as its item is taken
        });

        test("with concurrent 3 in unordered: the source's error", async () => {
          const pipeline = Yielded(
            unclosableIncrementSource(),
            Yielded.take(1),
            Yielded.map(() => later(undefined, 5).then(fail)),
            { concurrent: [3, "unordered"] },
          );
          await expect(pipeline.toArray()).rejects.toBe(closeError); // `take(1)` closes the source as soon as its item is taken
        });
      });

      describe("that error stops the pipeline at once: the last item, still in its callback", () => {
        test("one item at a time: it is given first, for the source is closed only when the reader asks again", async () => {
          const pipeline = Yielded(
            unclosableIncrementSource(),
            Yielded.take(1),
            Yielded.map((n) => later(n * 10, 5)),
          );
          expect(await givenBeforeTheError(pipeline)).toEqual([10]); // one item at a time closes the source when the reader asks again, after item 10
        });

        test("with concurrent 3 in one-per-step: it is not given", async () => {
          const pipeline = Yielded(
            unclosableIncrementSource(),
            Yielded.take(1),
            Yielded.map((n) => later(n * 10, 5)),
            { concurrent: [3, "one-per-step"] },
          );
          expect(await givenBeforeTheError(pipeline)).toEqual([]); // `take(1)` closes the source as soon as its item is taken
        });

        test("with concurrent 3 in many-per-step: it is not given", async () => {
          const pipeline = Yielded(
            unclosableIncrementSource(),
            Yielded.take(1),
            Yielded.map((n) => later(n * 10, 5)),
            { concurrent: 3 },
          );
          expect(await givenBeforeTheError(pipeline)).toEqual([]); // `take(1)` closes the source as soon as its item is taken
        });

        test("with concurrent 3 in unordered: it is not given", async () => {
          const pipeline = Yielded(
            unclosableIncrementSource(),
            Yielded.take(1),
            Yielded.map((n) => later(n * 10, 5)),
            { concurrent: [3, "unordered"] },
          );
          expect(await givenBeforeTheError(pipeline)).toEqual([]); // `take(1)` closes the source as soon as its item is taken
        });
      });

      describe("no end is told after it: an operator that holds items gives none", () => {
        test("one item at a time", async () => {
          const pipeline = Yielded(
            unclosableIncrementSource(),
            Yielded.take(2),
            Yielded.batch(() => true),
          );
          expect(await givenBeforeTheError(pipeline)).toEqual([]);
        });

        test("with concurrent 3 in one-per-step", async () => {
          const pipeline = Yielded(
            unclosableIncrementSource(),
            Yielded.take(2),
            Yielded.batch(() => true),
            { concurrent: [3, "one-per-step"] },
          );
          expect(await givenBeforeTheError(pipeline)).toEqual([]);
        });

        test("with concurrent 3 in many-per-step", async () => {
          const pipeline = Yielded(
            unclosableIncrementSource(),
            Yielded.take(2),
            Yielded.batch(() => true),
            { concurrent: 3 },
          );
          expect(await givenBeforeTheError(pipeline)).toEqual([]);
        });

        test("with concurrent 3 in unordered", async () => {
          const pipeline = Yielded(
            unclosableIncrementSource(),
            Yielded.take(2),
            Yielded.batch(() => true),
            { concurrent: [3, "unordered"] },
          );
          expect(await givenBeforeTheError(pipeline)).toEqual([]);
        });
      });
    });

    // `take(2)` closes the source once it has its two items. One item at a
    // time that is when it is asked for a third, as natively. With more at
    // once it goes on as soon as its second item is taken, so the source's
    // error stops the pipeline while that item is still on its way.
    describe("that error stops the pipeline at once: what is given before it", () => {
      test("natively what both items give is given first", () => {
        const native = Iterator.from(unclosableIncrementSource())
          .take(2)
          .flatMap((n) => [n, n + 100])
          .map((n) => n);
        const seen: number[] = [];
        const reading = () => {
          for (const item of native) seen.push(item);
        };
        expect(reading).toThrow(closeError);
        expect(seen).toEqual([1, 101, 2, 102]);
      });

      test("one item at a time gives what both items give, as natively", async () => {
        const pipeline = Yielded(
          unclosableIncrementSource(),
          Yielded.take(2),
          Yielded.flatMap((n) => [n, n + 100]),
          Yielded.map((n) => n),
        );
        expect(await givenBeforeTheError(pipeline)).toEqual([1, 101, 2, 102]);
      });

      test("concurrent 2 in one-per-step gives what the first item gives, and nothing of the second", async () => {
        const pipeline = Yielded(
          unclosableIncrementSource(),
          Yielded.take(2),
          Yielded.flatMap((n) => [n, n + 100]),
          Yielded.map((n) => n),
          { concurrent: [2, "one-per-step"] },
        );
        expect(await givenBeforeTheError(pipeline)).toEqual([1, 101]);
      });

      test("concurrent 2 in many-per-step gives the first of what the first item gives, and nothing of the second", async () => {
        const pipeline = Yielded(
          unclosableIncrementSource(),
          Yielded.take(2),
          Yielded.flatMap((n) => [n, n + 100]),
          Yielded.map((n) => n),
          { concurrent: 2 },
        );
        expect(await givenBeforeTheError(pipeline)).toEqual([1]);
      });

      test("concurrent 2 in unordered gives the first of what the first item gives, and nothing of the second", async () => {
        const pipeline = Yielded(
          unclosableIncrementSource(),
          Yielded.take(2),
          Yielded.flatMap((n) => [n, n + 100]),
          Yielded.map((n) => n),
          { concurrent: [2, "unordered"] },
        );
        expect(await givenBeforeTheError(pipeline)).toEqual([1]);
      });

      test("concurrent 5 in unordered gives the first of what the first item gives, and nothing of the second", async () => {
        const pipeline = Yielded(
          unclosableIncrementSource(),
          Yielded.take(2),
          Yielded.flatMap((n) => [n, n + 100]),
          Yielded.map((n) => n),
          { concurrent: [5, "unordered"] },
        );
        expect(await givenBeforeTheError(pipeline)).toEqual([1]);
      });
    });

    describe("while the next item is being read", () => {
      const slowUnclosableSource = () => {
        let count = 0;
        return {
          next: () => later({ done: false as const, value: ++count }, 5),
          return: (): Promise<never> => Promise.reject(closeError),
          [Symbol.asyncIterator]() {
            return this;
          },
        };
      };

      describe("a step that has enough gives that error, as natively", () => {
        test("one item at a time", async () => {
          const native = () =>
            Iterator.from(unclosableIncrementSource())
              .map((n) => n)
              .take(1)
              .toArray();
          expect(native).toThrow(closeError);
          const pipeline = Yielded(
            unclosableIncrementSource(),
            Yielded.map((n) => n),
            Yielded.take(1),
          );
          await expect(pipeline.toArray()).rejects.toBe(closeError);
        });

        test("with concurrent 3 in one-per-step", async () => {
          const native = () =>
            Iterator.from(unclosableIncrementSource())
              .map((n) => n)
              .take(1)
              .toArray();
          expect(native).toThrow(closeError);
          const pipeline = Yielded(
            unclosableIncrementSource(),
            Yielded.map((n) => n),
            Yielded.take(1),
            { concurrent: [3, "one-per-step"] },
          );
          await expect(pipeline.toArray()).rejects.toBe(closeError);
        });

        test("with concurrent 3 in many-per-step", async () => {
          const native = () =>
            Iterator.from(unclosableIncrementSource())
              .map((n) => n)
              .take(1)
              .toArray();
          expect(native).toThrow(closeError);
          const pipeline = Yielded(
            unclosableIncrementSource(),
            Yielded.map((n) => n),
            Yielded.take(1),
            { concurrent: 3 },
          );
          await expect(pipeline.toArray()).rejects.toBe(closeError);
        });

        test("with concurrent 3 in unordered", async () => {
          const native = () =>
            Iterator.from(unclosableIncrementSource())
              .map((n) => n)
              .take(1)
              .toArray();
          expect(native).toThrow(closeError);
          const pipeline = Yielded(
            unclosableIncrementSource(),
            Yielded.map((n) => n),
            Yielded.take(1),
            { concurrent: [3, "unordered"] },
          );
          await expect(pipeline.toArray()).rejects.toBe(closeError);
        });
      });

      describe("a step that has enough gives that error, over an async source", () => {
        test("one item at a time", async () => {
          const pipeline = Yielded(
            slowUnclosableSource(),
            Yielded.map((n) => n),
            Yielded.take(1),
          );
          await expect(pipeline.toArray()).rejects.toBe(closeError);
        });

        test("with concurrent 3 in one-per-step", async () => {
          const pipeline = Yielded(
            slowUnclosableSource(),
            Yielded.map((n) => n),
            Yielded.take(1),
            { concurrent: [3, "one-per-step"] },
          );
          await expect(pipeline.toArray()).rejects.toBe(closeError);
        });

        test("with concurrent 3 in many-per-step", async () => {
          const pipeline = Yielded(
            slowUnclosableSource(),
            Yielded.map((n) => n),
            Yielded.take(1),
            { concurrent: 3 },
          );
          await expect(pipeline.toArray()).rejects.toBe(closeError);
        });

        test("with concurrent 3 in unordered", async () => {
          const pipeline = Yielded(
            slowUnclosableSource(),
            Yielded.map((n) => n),
            Yielded.take(1),
            { concurrent: [3, "unordered"] },
          );
          await expect(pipeline.toArray()).rejects.toBe(closeError);
        });
      });

      describe("a resolver that leaves early gives that error, as natively", () => {
        test("one item at a time", async () => {
          const native = () =>
            Iterator.from(unclosableIncrementSource()).find((n) => n === 2);
          expect(native).toThrow(closeError);
          const found = Yielded(unclosableIncrementSource()).find(
            (n) => n === 2,
          );
          await expect(found).rejects.toBe(closeError);
        });

        test("with concurrent 3 in one-per-step", async () => {
          const native = () =>
            Iterator.from(unclosableIncrementSource()).find((n) => n === 2);
          expect(native).toThrow(closeError);
          const found = Yielded(unclosableIncrementSource(), {
            concurrent: [3, "one-per-step"],
          }).find((n) => n === 2);
          await expect(found).rejects.toBe(closeError);
        });

        test("with concurrent 3 in many-per-step", async () => {
          const native = () =>
            Iterator.from(unclosableIncrementSource()).find((n) => n === 2);
          expect(native).toThrow(closeError);
          const found = Yielded(unclosableIncrementSource(), {
            concurrent: 3,
          }).find((n) => n === 2);
          await expect(found).rejects.toBe(closeError);
        });

        test("with concurrent 3 in unordered", async () => {
          const native = () =>
            Iterator.from(unclosableIncrementSource()).find((n) => n === 2);
          expect(native).toThrow(closeError);
          const found = Yielded(unclosableIncrementSource(), {
            concurrent: [3, "unordered"],
          }).find((n) => n === 2);
          await expect(found).rejects.toBe(closeError);
        });
      });

      describe("a resolver that leaves early gives that error, over an async source", () => {
        test("one item at a time", async () => {
          const found = Yielded(slowUnclosableSource()).find((n) => n === 2);
          await expect(found).rejects.toBe(closeError);
        });

        test("with concurrent 3 in one-per-step", async () => {
          const found = Yielded(slowUnclosableSource(), {
            concurrent: [3, "one-per-step"],
          }).find((n) => n === 2);
          await expect(found).rejects.toBe(closeError);
        });

        test("with concurrent 3 in many-per-step", async () => {
          const found = Yielded(slowUnclosableSource(), { concurrent: 3 }).find(
            (n) => n === 2,
          );
          await expect(found).rejects.toBe(closeError);
        });

        test("with concurrent 3 in unordered", async () => {
          const found = Yielded(slowUnclosableSource(), {
            concurrent: [3, "unordered"],
          }).find((n) => n === 2);
          await expect(found).rejects.toBe(closeError);
        });
      });

      describe("a callback's error stays, over an async source", () => {
        test("one item at a time", async () => {
          const pipeline = Yielded(
            slowUnclosableSource(),
            Yielded.map((n) => (n === 2 ? fail() : n)),
          );
          await expect(pipeline.toArray()).rejects.toBe(error);
        });

        test("with concurrent 3 in one-per-step", async () => {
          const pipeline = Yielded(
            slowUnclosableSource(),
            Yielded.map((n) => (n === 2 ? fail() : n)),
            { concurrent: [3, "one-per-step"] },
          );
          await expect(pipeline.toArray()).rejects.toBe(error);
        });

        test("with concurrent 3 in many-per-step", async () => {
          const pipeline = Yielded(
            slowUnclosableSource(),
            Yielded.map((n) => (n === 2 ? fail() : n)),
            { concurrent: 3 },
          );
          await expect(pipeline.toArray()).rejects.toBe(error);
        });

        test("with concurrent 3 in unordered", async () => {
          const pipeline = Yielded(
            slowUnclosableSource(),
            Yielded.map((n) => (n === 2 ? fail() : n)),
            { concurrent: [3, "unordered"] },
          );
          await expect(pipeline.toArray()).rejects.toBe(error);
        });
      });
    });

    describe("a step further down that has enough too doesn't hide that error", () => {
      test("one item at a time", async () => {
        const native = () =>
          Iterator.from(unclosableIncrementSource())
            .take(5)
            .drop(1)
            .take(3)
            .toArray();
        expect(native).toThrow(closeError);
        const pipeline = Yielded(
          unclosableIncrementSource(),
          Yielded.take(5),
          Yielded.dropLast(1),
          Yielded.take(3),
        );
        await expect(pipeline.toArray()).rejects.toBe(closeError);
      });

      test("with concurrent 3 in one-per-step", async () => {
        const native = () =>
          Iterator.from(unclosableIncrementSource())
            .take(5)
            .drop(1)
            .take(3)
            .toArray();
        expect(native).toThrow(closeError);
        const pipeline = Yielded(
          unclosableIncrementSource(),
          Yielded.take(5),
          Yielded.dropLast(1),
          Yielded.take(3),
          { concurrent: [3, "one-per-step"] },
        );
        await expect(pipeline.toArray()).rejects.toBe(closeError);
      });

      test("with concurrent 3 in many-per-step", async () => {
        const native = () =>
          Iterator.from(unclosableIncrementSource())
            .take(5)
            .drop(1)
            .take(3)
            .toArray();
        expect(native).toThrow(closeError);
        const pipeline = Yielded(
          unclosableIncrementSource(),
          Yielded.take(5),
          Yielded.dropLast(1),
          Yielded.take(3),
          { concurrent: 3 },
        );
        await expect(pipeline.toArray()).rejects.toBe(closeError);
      });

      test("with concurrent 3 in unordered", async () => {
        const native = () =>
          Iterator.from(unclosableIncrementSource())
            .take(5)
            .drop(1)
            .take(3)
            .toArray();
        expect(native).toThrow(closeError);
        const pipeline = Yielded(
          unclosableIncrementSource(),
          Yielded.take(5),
          Yielded.dropLast(1),
          Yielded.take(3),
          { concurrent: [3, "unordered"] },
        );
        await expect(pipeline.toArray()).rejects.toBe(closeError);
      });
    });

    test("when the pipeline ends by itself, that error is the caller's", async () => {
      const native = () =>
        Iterator.from(unclosableIncrementSource()).take(1).toArray();
      expect(native).toThrow(closeError);
      const pipeline = Yielded(unclosableIncrementSource(), Yielded.take(1));
      await expect(pipeline.toArray()).rejects.toBe(closeError);
    });
  });

  test("a Promise that rejects where an operator writes it", async () => {
    const { source, log } = tracked(range(Infinity));
    const pipeline = Yielded(
      source,
      Yielded.map((n) => (n === 2 ? Promise.reject(error) : later(n))),
    );
    await expect(pipeline.toArray()).rejects.toBe(error);
    expect(log).toEqual({ reads: 2, closed: true });
  });

  test("a source that throws: the error is the caller's, and operators are closed", async () => {
    const operator = { closed: false };
    const closeNotingOperator = () => ({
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
    const throwingSource = (function* () {
      yield 1;
      throw error;
    })();
    await expect(
      Yielded(throwingSource, closeNotingOperator).toArray(),
    ).rejects.toBe(error);
    expect(operator.closed).toBe(true);
  });

  test("a falsy error is an error like any other", async () => {
    const throwUndefined = () => {
      throw undefined;
    };
    const { source, log } = tracked(range(Infinity));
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

  describe("a source whose return() answers something that is no object is a TypeError, as natively", () => {
    /** Gives 1, 2, 3 and so on, and its `return()` answers `answer`. */
    const answeringIncrementSource = (answer: unknown) => {
      let n = 0;
      return {
        next: () => ({ done: false as const, value: ++n }),
        return: () => answer as IteratorReturnResult<undefined>,
        [Symbol.iterator]() {
          return this;
        },
      };
    };
    const answeringAsyncIncrementSource = (answer: unknown) => {
      let n = 0;
      return {
        next: async () => ({ done: false as const, value: ++n }),
        return: async () => answer as IteratorReturnResult<undefined>,
        [Symbol.asyncIterator]() {
          return this;
        },
      };
    };

    describe("when a step has enough, one item at a time", () => {
      test("it answers undefined", async () => {
        const native = () =>
          Iterator.from(answeringIncrementSource(undefined)).take(1).toArray();
        expect(native).toThrow(TypeError);
        const pipeline = Yielded(
          answeringIncrementSource(undefined),
          Yielded.take(1),
        );
        await expect(pipeline.toArray()).rejects.toThrow(TypeError);
      });

      test("it answers null", async () => {
        const native = () =>
          Iterator.from(answeringIncrementSource(null)).take(1).toArray();
        expect(native).toThrow(TypeError);
        const pipeline = Yielded(
          answeringIncrementSource(null),
          Yielded.take(1),
        );
        await expect(pipeline.toArray()).rejects.toThrow(TypeError);
      });

      test("it answers a number", async () => {
        const native = () =>
          Iterator.from(answeringIncrementSource(1)).take(1).toArray();
        expect(native).toThrow(TypeError);
        const pipeline = Yielded(answeringIncrementSource(1), Yielded.take(1));
        await expect(pipeline.toArray()).rejects.toThrow(TypeError);
      });

      test("it answers a string", async () => {
        const native = () =>
          Iterator.from(answeringIncrementSource("done")).take(1).toArray();
        expect(native).toThrow(TypeError);
        const pipeline = Yielded(
          answeringIncrementSource("done"),
          Yielded.take(1),
        );
        await expect(pipeline.toArray()).rejects.toThrow(TypeError);
      });
    });

    describe("when a step has enough, and it answers undefined", () => {
      test("with concurrent 3 in one-per-step", async () => {
        const native = () =>
          Iterator.from(answeringIncrementSource(undefined)).take(1).toArray();
        expect(native).toThrow(TypeError);
        const pipeline = Yielded(
          answeringIncrementSource(undefined),
          Yielded.take(1),
          {
            concurrent: [3, "one-per-step"],
          },
        );
        await expect(pipeline.toArray()).rejects.toThrow(TypeError);
      });

      test("with concurrent 3 in many-per-step", async () => {
        const native = () =>
          Iterator.from(answeringIncrementSource(undefined)).take(1).toArray();
        expect(native).toThrow(TypeError);
        const pipeline = Yielded(
          answeringIncrementSource(undefined),
          Yielded.take(1),
          {
            concurrent: 3,
          },
        );
        await expect(pipeline.toArray()).rejects.toThrow(TypeError);
      });

      test("with concurrent 3 in unordered", async () => {
        const native = () =>
          Iterator.from(answeringIncrementSource(undefined)).take(1).toArray();
        expect(native).toThrow(TypeError);
        const pipeline = Yielded(
          answeringIncrementSource(undefined),
          Yielded.take(1),
          {
            concurrent: [3, "unordered"],
          },
        );
        await expect(pipeline.toArray()).rejects.toThrow(TypeError);
      });
    });

    describe("when the reader returns the pipeline, and it answers undefined", () => {
      test("a pipeline with a step", async () => {
        const native = Iterator.from(answeringIncrementSource(undefined)).map(
          (n) => n,
        );
        native.next();
        expect(() => native.return?.()).toThrow(TypeError);
        const pipeline = Yielded(
          answeringIncrementSource(undefined),
          Yielded.map((n) => n),
        );
        await pipeline.next();
        await expect(pipeline.return()).rejects.toThrow(TypeError);
      });

      test("a pipeline with no steps", async () => {
        const pipeline = Yielded(answeringIncrementSource(undefined));
        await pipeline.next();
        await expect(pipeline.return()).rejects.toThrow(TypeError);
      });

      test("a loop that breaks", async () => {
        const native = () => {
          for (const n of answeringIncrementSource(undefined)) return n;
        };
        expect(native).toThrow(TypeError);
        const reading = (async () => {
          const pipeline = Yielded(answeringIncrementSource(undefined));
          for await (const n of pipeline) return n;
        })();
        await expect(reading).rejects.toThrow(TypeError);
      });
    });

    describe("when the reader returns a pipeline that was never read, and it answers undefined", () => {
      test("a pipeline with a step", async () => {
        const native = Iterator.from(answeringIncrementSource(undefined)).map(
          (n) => n,
        );
        expect(() => native.return?.()).toThrow(TypeError);
        const pipeline = Yielded(
          answeringIncrementSource(undefined),
          Yielded.map((n) => n),
        );
        await expect(pipeline.return()).rejects.toThrow(TypeError);
      });

      test("a pipeline with no steps", async () => {
        const pipeline = Yielded(answeringIncrementSource(undefined));
        await expect(pipeline.return()).rejects.toThrow(TypeError);
      });

      test("over an async source", async () => {
        const pipeline = Yielded(
          answeringAsyncIncrementSource(undefined),
          Yielded.map((n) => n),
        );
        await expect(pipeline.return()).rejects.toThrow(TypeError);
      });

      test("one that answers an object is closed with no error", async () => {
        const native = Iterator.from(answeringIncrementSource({})).map(
          (n) => n,
        );
        expect(native.return?.()).toEqual({ done: true, value: undefined });
        const pipeline = Yielded(
          answeringIncrementSource({}),
          Yielded.map((n) => n),
        );
        expect(await pipeline.return()).toEqual({
          done: true,
          value: undefined,
        });
      });
    });

    describe("over an async source, where it answers undefined", () => {
      test("when a step has enough", async () => {
        const native = (async () => {
          for await (const n of answeringAsyncIncrementSource(undefined))
            return n;
        })();
        await expect(native).rejects.toThrow(TypeError);
        const pipeline = Yielded(
          answeringAsyncIncrementSource(undefined),
          Yielded.take(1),
        );
        await expect(pipeline.toArray()).rejects.toThrow(TypeError);
      });

      test("when the reader returns the pipeline", async () => {
        const pipeline = Yielded(
          answeringAsyncIncrementSource(undefined),
          Yielded.map((n) => n),
        );
        await pipeline.next();
        await expect(pipeline.return()).rejects.toThrow(TypeError);
      });
    });

    test("one that answers an object is closed with no error", async () => {
      const native = Iterator.from(answeringIncrementSource({})).take(1);
      expect(native.toArray()).toEqual([1]);
      const pipeline = Yielded(answeringIncrementSource({}), Yielded.take(1));
      expect(await pipeline.toArray()).toEqual([1]);
    });
  });

  describe("an async generator source has run its finally blocks before the pipeline answers, as natively", () => {
    /** Gives 1, 2 and 3 in three nested `try` blocks, whose `finally` blocks each take 5 ms. */
    async function* nestedBlocksSource(ran: string[]) {
      try {
        try {
          try {
            yield 1;
            yield 2;
            yield 3;
          } finally {
            await later(undefined, 5);
            ran.push("inner");
          }
        } finally {
          await later(undefined, 5);
          ran.push("middle");
        }
      } finally {
        await later(undefined, 5);
        ran.push("outer");
      }
    }
    /** Gives 1, 2 and 3 through three generators that call each other, each with a `finally` block that takes 5 ms. */
    async function* nestedCallsSource(ran: string[]) {
      async function* innermost() {
        try {
          yield 1;
          yield 2;
          yield 3;
        } finally {
          await later(undefined, 5);
          ran.push("innermost generator");
        }
      }
      async function* middle() {
        try {
          yield* innermost(); // one generator hands over to another
        } finally {
          await later(undefined, 5);
          ran.push("middle generator");
        }
      }
      try {
        for await (const item of middle()) yield item; // and one reads another in a loop of its own
      } finally {
        await later(undefined, 5);
        ran.push("outer generator");
      }
    }
    const fail = () => {
      throw error;
    };
    /**
     * What `for await` does with a body that fails, written out: it returns
     * the iterator, waits for that, drops what the return throws, and only
     * then throws the body's error.
     */
    const readByHand = async (
      source: AsyncIterable<number>,
      body: (item: number) => unknown,
    ) => {
      const iterator = source[Symbol.asyncIterator]();
      while (true) {
        const next = await iterator.next();
        if (next.done) return;
        try {
          await body(next.value);
        } catch (failure) {
          await iterator.return?.().catch(() => undefined);
          throw failure;
        }
      }
    };

    describe("nested try blocks, after a callback has thrown", () => {
      test("natively, with for await", async () => {
        const ran: string[] = [];
        const reading = (async () => {
          for await (const _item of nestedBlocksSource(ran)) fail();
        })();
        await expect(reading).rejects.toBe(error);
        expect(ran).toEqual(["inner", "middle", "outer"]);
      });

      test("natively, with what for await does written out in a while loop", async () => {
        const ran: string[] = [];
        const reading = readByHand(nestedBlocksSource(ran), fail);
        await expect(reading).rejects.toBe(error);
        expect(ran).toEqual(["inner", "middle", "outer"]);
      });

      test("in Yielded, one item at a time", async () => {
        const ran: string[] = [];
        const pipeline = Yielded(nestedBlocksSource(ran), Yielded.map(fail));
        await expect(pipeline.toArray()).rejects.toBe(error);
        expect(ran).toEqual(["inner", "middle", "outer"]);
      });

      test("in Yielded, with concurrent 3 in one-per-step", async () => {
        const ran: string[] = [];
        const pipeline = Yielded(nestedBlocksSource(ran), Yielded.map(fail), {
          concurrent: [3, "one-per-step"],
        });
        await expect(pipeline.toArray()).rejects.toBe(error);
        expect(ran).toEqual(["inner", "middle", "outer"]);
      });

      test("in Yielded, with concurrent 3 in many-per-step", async () => {
        const ran: string[] = [];
        const pipeline = Yielded(nestedBlocksSource(ran), Yielded.map(fail), {
          concurrent: 3,
        });
        await expect(pipeline.toArray()).rejects.toBe(error);
        expect(ran).toEqual(["inner", "middle", "outer"]);
      });

      test("in Yielded, with concurrent 3 in unordered", async () => {
        const ran: string[] = [];
        const pipeline = Yielded(nestedBlocksSource(ran), Yielded.map(fail), {
          concurrent: [3, "unordered"],
        });
        await expect(pipeline.toArray()).rejects.toBe(error);
        expect(ran).toEqual(["inner", "middle", "outer"]);
      });
    });

    describe("generators that call each other, after a callback has thrown", () => {
      test("natively, with for await", async () => {
        const ran: string[] = [];
        const reading = (async () => {
          for await (const _item of nestedCallsSource(ran)) fail();
        })();
        await expect(reading).rejects.toBe(error);
        expect(ran).toEqual([
          "innermost generator",
          "middle generator",
          "outer generator",
        ]);
      });

      test("natively, with what for await does written out in a while loop", async () => {
        const ran: string[] = [];
        const reading = readByHand(nestedCallsSource(ran), fail);
        await expect(reading).rejects.toBe(error);
        expect(ran).toEqual([
          "innermost generator",
          "middle generator",
          "outer generator",
        ]);
      });

      test("in Yielded, one item at a time", async () => {
        const ran: string[] = [];
        const pipeline = Yielded(nestedCallsSource(ran), Yielded.map(fail));
        await expect(pipeline.toArray()).rejects.toBe(error);
        expect(ran).toEqual([
          "innermost generator",
          "middle generator",
          "outer generator",
        ]);
      });

      test("in Yielded, with concurrent 3 in one-per-step", async () => {
        const ran: string[] = [];
        const pipeline = Yielded(nestedCallsSource(ran), Yielded.map(fail), {
          concurrent: [3, "one-per-step"],
        });
        await expect(pipeline.toArray()).rejects.toBe(error);
        expect(ran).toEqual([
          "innermost generator",
          "middle generator",
          "outer generator",
        ]);
      });

      test("in Yielded, with concurrent 3 in many-per-step", async () => {
        const ran: string[] = [];
        const pipeline = Yielded(nestedCallsSource(ran), Yielded.map(fail), {
          concurrent: 3,
        });
        await expect(pipeline.toArray()).rejects.toBe(error);
        expect(ran).toEqual([
          "innermost generator",
          "middle generator",
          "outer generator",
        ]);
      });

      test("in Yielded, with concurrent 3 in unordered", async () => {
        const ran: string[] = [];
        const pipeline = Yielded(nestedCallsSource(ran), Yielded.map(fail), {
          concurrent: [3, "unordered"],
        });
        await expect(pipeline.toArray()).rejects.toBe(error);
        expect(ran).toEqual([
          "innermost generator",
          "middle generator",
          "outer generator",
        ]);
      });
    });

    describe("nested try blocks, when two items are enough", () => {
      test("natively, with for await", async () => {
        const ran: string[] = [];
        const seen: number[] = [];
        for await (const item of nestedBlocksSource(ran)) {
          seen.push(item);
          if (seen.length === 2) break;
        }
        expect(seen).toEqual([1, 2]);
        expect(ran).toEqual(["inner", "middle", "outer"]);
      });

      test("natively, with what for await does written out in a while loop", async () => {
        const ran: string[] = [];
        const seen: number[] = [];
        const iterator = nestedBlocksSource(ran)[Symbol.asyncIterator]();
        while (seen.length < 2) {
          const next = await iterator.next();
          if (next.done) break;
          seen.push(next.value);
        }
        await iterator.return(undefined); // a loop that is left returns the iterator, and waits for that
        expect(seen).toEqual([1, 2]);
        expect(ran).toEqual(["inner", "middle", "outer"]);
      });

      test("in Yielded, one item at a time", async () => {
        const ran: string[] = [];
        const pipeline = Yielded(nestedBlocksSource(ran), Yielded.take(2));
        expect(await pipeline.toArray()).toEqual([1, 2]);
        expect(ran).toEqual(["inner", "middle", "outer"]);
      });

      test("in Yielded, with concurrent 3 in one-per-step", async () => {
        const ran: string[] = [];
        const pipeline = Yielded(nestedBlocksSource(ran), Yielded.take(2), {
          concurrent: [3, "one-per-step"],
        });
        expect(await pipeline.toArray()).toEqual([1, 2]);
        expect(ran).toEqual(["inner", "middle", "outer"]);
      });

      test("in Yielded, with concurrent 3 in many-per-step", async () => {
        const ran: string[] = [];
        const pipeline = Yielded(nestedBlocksSource(ran), Yielded.take(2), {
          concurrent: 3,
        });
        expect(await pipeline.toArray()).toEqual([1, 2]);
        expect(ran).toEqual(["inner", "middle", "outer"]);
      });

      test("in Yielded, with concurrent 3 in unordered", async () => {
        const ran: string[] = [];
        const pipeline = Yielded(nestedBlocksSource(ran), Yielded.take(2), {
          concurrent: [3, "unordered"],
        });
        expect(await pipeline.toArray()).toEqual([1, 2]);
        expect(ran).toEqual(["inner", "middle", "outer"]);
      });
    });

    describe("generators that call each other, when two items are enough", () => {
      test("natively, with for await", async () => {
        const ran: string[] = [];
        const seen: number[] = [];
        for await (const item of nestedCallsSource(ran)) {
          seen.push(item);
          if (seen.length === 2) break;
        }
        expect(seen).toEqual([1, 2]);
        expect(ran).toEqual([
          "innermost generator",
          "middle generator",
          "outer generator",
        ]);
      });

      test("natively, with what for await does written out in a while loop", async () => {
        const ran: string[] = [];
        const seen: number[] = [];
        const iterator = nestedCallsSource(ran)[Symbol.asyncIterator]();
        while (seen.length < 2) {
          const next = await iterator.next();
          if (next.done) break;
          seen.push(next.value);
        }
        await iterator.return(undefined); // a loop that is left returns the iterator, and waits for that
        expect(seen).toEqual([1, 2]);
        expect(ran).toEqual([
          "innermost generator",
          "middle generator",
          "outer generator",
        ]);
      });

      test("in Yielded, one item at a time", async () => {
        const ran: string[] = [];
        const pipeline = Yielded(nestedCallsSource(ran), Yielded.take(2));
        expect(await pipeline.toArray()).toEqual([1, 2]);
        expect(ran).toEqual([
          "innermost generator",
          "middle generator",
          "outer generator",
        ]);
      });

      test("in Yielded, with concurrent 3 in one-per-step", async () => {
        const ran: string[] = [];
        const pipeline = Yielded(nestedCallsSource(ran), Yielded.take(2), {
          concurrent: [3, "one-per-step"],
        });
        expect(await pipeline.toArray()).toEqual([1, 2]);
        expect(ran).toEqual([
          "innermost generator",
          "middle generator",
          "outer generator",
        ]);
      });

      test("in Yielded, with concurrent 3 in many-per-step", async () => {
        const ran: string[] = [];
        const pipeline = Yielded(nestedCallsSource(ran), Yielded.take(2), {
          concurrent: 3,
        });
        expect(await pipeline.toArray()).toEqual([1, 2]);
        expect(ran).toEqual([
          "innermost generator",
          "middle generator",
          "outer generator",
        ]);
      });

      test("in Yielded, with concurrent 3 in unordered", async () => {
        const ran: string[] = [];
        const pipeline = Yielded(nestedCallsSource(ran), Yielded.take(2), {
          concurrent: [3, "unordered"],
        });
        expect(await pipeline.toArray()).toEqual([1, 2]);
        expect(ran).toEqual([
          "innermost generator",
          "middle generator",
          "outer generator",
        ]);
      });
    });
  });

  describe("after a callback has thrown, flatMap's inner iterator has closed before the source is told to return, as natively", () => {
    /** Gives 1, 2, 3 and so on, and notes when it is closed. */
    function* endlessSource(closed: string[]) {
      let n = 0;
      try {
        while (true) yield ++n;
      } finally {
        closed.push("source");
      }
    }
    /** For 2 it gives 20 and 21, and takes 5 ms to close. */
    const slowlyClosingInner = (closed: string[]) =>
      async function* inner(n: number) {
        try {
          yield n * 10;
          yield n * 10 + 1;
        } finally {
          await later(undefined, 5);
          closed.push(`inner ${n}`);
        }
      };
    const failAt20 = (n: number) => {
      if (n === 20) throw error; // the first item of the second inner
      return n;
    };

    test("natively, with generators that read each other, read in a while loop", async () => {
      const closed: string[] = [];
      const inner = slowlyClosingInner(closed);
      async function* flatMapped() {
        for (const n of endlessSource(closed)) {
          for await (const item of inner(n)) yield item;
        }
      }
      async function* mapped() {
        for await (const item of flatMapped()) yield failAt20(item);
      }
      const iterator = mapped();
      const reading = (async () => {
        while (!(await iterator.next()).done);
      })();
      await expect(reading).rejects.toBe(error);
      expect(closed).toEqual(["inner 1", "inner 2", "source"]);
    });

    test("in Yielded, one item at a time", async () => {
      const closed: string[] = [];
      const pipeline = Yielded(
        endlessSource(closed),
        Yielded.flatMap(slowlyClosingInner(closed)),
        Yielded.map(failAt20),
      );
      await expect(pipeline.toArray()).rejects.toBe(error);
      expect(closed).toEqual(["inner 1", "inner 2", "source"]);
    });

    test("in Yielded, with concurrent 3 in one-per-step: the source is the last to close", async () => {
      const closed: string[] = [];
      const pipeline = Yielded(
        endlessSource(closed),
        Yielded.flatMap(slowlyClosingInner(closed)),
        Yielded.map(failAt20),
        { concurrent: [3, "one-per-step"] },
      );
      await expect(pipeline.toArray()).rejects.toBe(error);
      expect(closed.at(-1)).toBe("source");
      expect(closed).toContain("inner 2");
    });

    test("in Yielded, with concurrent 3 in many-per-step: the source is the last to close", async () => {
      const closed: string[] = [];
      const pipeline = Yielded(
        endlessSource(closed),
        Yielded.flatMap(slowlyClosingInner(closed)),
        Yielded.map(failAt20),
        { concurrent: 3 },
      );
      await expect(pipeline.toArray()).rejects.toBe(error);
      expect(closed.at(-1)).toBe("source");
      expect(closed).toContain("inner 2");
    });

    test("in Yielded, with concurrent 3 in unordered: the source is the last to close", async () => {
      const closed: string[] = [];
      const pipeline = Yielded(
        endlessSource(closed),
        Yielded.flatMap(slowlyClosingInner(closed)),
        Yielded.map(failAt20),
        { concurrent: [3, "unordered"] },
      );
      await expect(pipeline.toArray()).rejects.toBe(error);
      expect(closed.at(-1)).toBe("source");
      expect(closed).toContain("inner 2");
    });
  });

  describe("flatMap's inner iterator whose return() answers something that is no object is a TypeError, as natively", () => {
    /** An endless iterator of 1s, whose `return()` answers `answer`. */
    const innerAnswering = (answer: unknown) => () => ({
      next: () => ({ done: false as const, value: 1 }),
      return: () => answer as IteratorResult<number>,
      [Symbol.iterator]() {
        return this;
      },
    });

    test("natively, with Iterator.from", () => {
      const helper = Iterator.from([1, 2])
        .flatMap(innerAnswering(undefined))
        .take(1);
      expect(() => helper.toArray()).toThrow(TypeError);
    });

    test("in Yielded, one item at a time", async () => {
      const pipeline = Yielded(
        [1, 2],
        Yielded.flatMap(innerAnswering(undefined)),
        Yielded.take(1),
      );
      await expect(pipeline.toArray()).rejects.toThrow(TypeError);
    });

    test("in Yielded, with concurrent 3 in one-per-step", async () => {
      const pipeline = Yielded(
        [1, 2],
        Yielded.flatMap(innerAnswering(undefined)),
        Yielded.take(1),
        { concurrent: [3, "one-per-step"] },
      );
      await expect(pipeline.toArray()).rejects.toThrow(TypeError);
    });

    test("in Yielded, with concurrent 3 in many-per-step", async () => {
      const pipeline = Yielded(
        [1, 2],
        Yielded.flatMap(innerAnswering(undefined)),
        Yielded.take(1),
        { concurrent: 3 },
      );
      await expect(pipeline.toArray()).rejects.toThrow(TypeError);
    });

    test("in Yielded, with concurrent 3 in unordered", async () => {
      const pipeline = Yielded(
        [1, 2],
        Yielded.flatMap(innerAnswering(undefined)),
        Yielded.take(1),
        { concurrent: [3, "unordered"] },
      );
      await expect(pipeline.toArray()).rejects.toThrow(TypeError);
    });

    test("after a callback has thrown the callback's error stays, as natively", async () => {
      const fail = () => {
        throw error;
      };
      const helper = Iterator.from([1, 2])
        .flatMap(innerAnswering(undefined))
        .map(fail);
      expect(() => helper.toArray()).toThrow(error);
      const pipeline = Yielded(
        [1, 2],
        Yielded.flatMap(innerAnswering(undefined)),
        Yielded.map(fail),
      );
      await expect(pipeline.toArray()).rejects.toBe(error);
    });

    test("one that answers an object closes as before", async () => {
      const pipeline = Yielded(
        [1, 2],
        Yielded.flatMap(innerAnswering({ done: true, value: undefined })),
        Yielded.take(1),
      );
      expect(await pipeline.toArray()).toEqual([1]);
    });
  });
});

describe("every generator is told to return", () => {
  describe("an error tells them all, and comes once each has returned, as natively", () => {
    test("one item at a time", async () => {
      const failure = new Error("item 2");
      const closed: string[] = [];
      const closesSlowly = async () => {
        await later(undefined, 20);
        closed.push("above");
      };
      const returned: string[] = [];
      const { source, log } = tracked(range(Infinity));
      const pipeline = Yielded(
        source,
        noting<number>("above", returned, closesSlowly),
        Yielded.map(async (n) => {
          if (n === 2) throw failure;
          return n;
        }),
        noting<number>("below", returned),
      );
      await expect(pipeline.toArray()).rejects.toBe(failure);
      expect(closed).toEqual(["above"]); // the error came once "above" had finished closing
      expect(returned.toSorted()).toEqual(["above", "below"]);
      expect(log.closed).toBe(true);
    });

    test("with concurrent 3 in one-per-step", async () => {
      const failure = new Error("item 2");
      const closed: string[] = [];
      const closesSlowly = async () => {
        await later(undefined, 20);
        closed.push("above");
      };
      const returned: string[] = [];
      const { source, log } = tracked(range(Infinity));
      const pipeline = Yielded(
        source,
        noting<number>("above", returned, closesSlowly),
        Yielded.map(async (n) => {
          if (n === 2) throw failure;
          return n;
        }),
        noting<number>("below", returned),
        { concurrent: [3, "one-per-step"] },
      );
      await expect(pipeline.toArray()).rejects.toBe(failure);
      expect(closed).toEqual(["above"]); // the error came once "above" had finished closing
      expect(returned.toSorted()).toEqual(["above", "below"]);
      expect(log.closed).toBe(true);
    });

    test("with concurrent 3 in many-per-step", async () => {
      const failure = new Error("item 2");
      const closed: string[] = [];
      const closesSlowly = async () => {
        await later(undefined, 20);
        closed.push("above");
      };
      const returned: string[] = [];
      const { source, log } = tracked(range(Infinity));
      const pipeline = Yielded(
        source,
        noting<number>("above", returned, closesSlowly),
        Yielded.map(async (n) => {
          if (n === 2) throw failure;
          return n;
        }),
        noting<number>("below", returned),
        { concurrent: 3 },
      );
      await expect(pipeline.toArray()).rejects.toBe(failure);
      expect(closed).toEqual(["above"]); // the error came once "above" had finished closing
      expect(returned.toSorted()).toEqual(["above", "below"]);
      expect(log.closed).toBe(true);
    });

    test("with concurrent 3 in unordered", async () => {
      const failure = new Error("item 2");
      const closed: string[] = [];
      const closesSlowly = async () => {
        await later(undefined, 20);
        closed.push("above");
      };
      const returned: string[] = [];
      const { source, log } = tracked(range(Infinity));
      const pipeline = Yielded(
        source,
        noting<number>("above", returned, closesSlowly),
        Yielded.map(async (n) => {
          if (n === 2) throw failure;
          return n;
        }),
        noting<number>("below", returned),
        { concurrent: [3, "unordered"] },
      );
      await expect(pipeline.toArray()).rejects.toBe(failure);
      expect(closed).toEqual(["above"]); // the error came once "above" had finished closing
      expect(returned.toSorted()).toEqual(["above", "below"]);
      expect(log.closed).toBe(true);
    });
  });

  describe("the caller's abort ends the wait for them at once, also after an error", () => {
    test("one item at a time", async () => {
      const failure = new Error("item 2");
      const neverCloses = () => new Promise<never>(() => undefined);
      const returned: string[] = [];
      const controller = new AbortController();
      const pipeline = Yielded(
        range(Infinity),
        noting<number>("above", returned, neverCloses),
        Yielded.map(async (n) => {
          if (n === 2) throw failure;
          return n;
        }),
        { signal: controller.signal },
      );
      const reading = pipeline.toArray();
      await later(undefined, 10); // "above" is told to return by now, and never finishes
      controller.abort(new Error("abort"));
      await expect(reading).rejects.toBe(failure); // the first error stays
    });

    test("with concurrent 3 in one-per-step", async () => {
      const failure = new Error("item 2");
      const neverCloses = () => new Promise<never>(() => undefined);
      const returned: string[] = [];
      const controller = new AbortController();
      const pipeline = Yielded(
        range(Infinity),
        noting<number>("above", returned, neverCloses),
        Yielded.map(async (n) => {
          if (n === 2) throw failure;
          return n;
        }),
        { signal: controller.signal, concurrent: [3, "one-per-step"] },
      );
      const reading = pipeline.toArray();
      await later(undefined, 10); // "above" is told to return by now, and never finishes
      controller.abort(new Error("abort"));
      await expect(reading).rejects.toBe(failure); // the first error stays
    });

    test("with concurrent 3 in many-per-step", async () => {
      const failure = new Error("item 2");
      const neverCloses = () => new Promise<never>(() => undefined);
      const returned: string[] = [];
      const controller = new AbortController();
      const pipeline = Yielded(
        range(Infinity),
        noting<number>("above", returned, neverCloses),
        Yielded.map(async (n) => {
          if (n === 2) throw failure;
          return n;
        }),
        { signal: controller.signal, concurrent: 3 },
      );
      const reading = pipeline.toArray();
      await later(undefined, 10); // "above" is told to return by now, and never finishes
      controller.abort(new Error("abort"));
      await expect(reading).rejects.toBe(failure); // the first error stays
    });

    test("with concurrent 3 in unordered", async () => {
      const failure = new Error("item 2");
      const neverCloses = () => new Promise<never>(() => undefined);
      const returned: string[] = [];
      const controller = new AbortController();
      const pipeline = Yielded(
        range(Infinity),
        noting<number>("above", returned, neverCloses),
        Yielded.map(async (n) => {
          if (n === 2) throw failure;
          return n;
        }),
        { signal: controller.signal, concurrent: [3, "unordered"] },
      );
      const reading = pipeline.toArray();
      await later(undefined, 10); // "above" is told to return by now, and never finishes
      controller.abort(new Error("abort"));
      await expect(reading).rejects.toBe(failure); // the first error stays
    });
  });

  describe("a pipeline that ends without an error waits until each has returned", () => {
    test("one item at a time", async () => {
      let closed = false;
      const closesSlowly = async () => {
        await later(undefined, 20);
        closed = true;
      };
      const pipeline = Yielded(
        tracked(range(Infinity)).source,
        noting<number>("slow", [], closesSlowly),
        Yielded.take(2),
      );
      expect(await pipeline.toArray()).toEqual([1, 2]);
      expect(closed).toBe(true);
    });

    test("with concurrent 3 in one-per-step", async () => {
      let closed = false;
      const closesSlowly = async () => {
        await later(undefined, 20);
        closed = true;
      };
      const pipeline = Yielded(
        tracked(range(Infinity)).source,
        noting<number>("slow", [], closesSlowly),
        Yielded.take(2),
        { concurrent: [3, "one-per-step"] },
      );
      expect(await pipeline.toArray()).toEqual([1, 2]);
      expect(closed).toBe(true);
    });

    test("with concurrent 3 in many-per-step", async () => {
      let closed = false;
      const closesSlowly = async () => {
        await later(undefined, 20);
        closed = true;
      };
      const pipeline = Yielded(
        tracked(range(Infinity)).source,
        noting<number>("slow", [], closesSlowly),
        Yielded.take(2),
        { concurrent: 3 },
      );
      expect(await pipeline.toArray()).toEqual([1, 2]);
      expect(closed).toBe(true);
    });

    test("with concurrent 3 in unordered", async () => {
      let closed = false;
      const closesSlowly = async () => {
        await later(undefined, 20);
        closed = true;
      };
      const pipeline = Yielded(
        tracked(range(Infinity)).source,
        noting<number>("slow", [], closesSlowly),
        Yielded.take(2),
        { concurrent: [3, "unordered"] },
      );
      expect(await pipeline.toArray()).toEqual([1, 2]);
      expect(closed).toBe(true);
    });
  });

  describe("a step that has enough closes what is above it before the step below it is told the end", () => {
    test("one item at a time", async () => {
      const returned: string[] = [];
      const closesSlowly = async () => {
        await later(undefined, 20);
        returned.push("above is closed");
      };
      const pipeline = Yielded(
        tracked(range(Infinity)).source,
        noting<number>("above", returned, closesSlowly),
        Yielded.take(1),
        noting<number>("below", returned),
      );
      expect(await pipeline.toArray()).toEqual([1]);
      expect(returned).toEqual(["above", "above is closed", "below"]); // as `Iterator.from(…)` closes its helpers
    });

    test("with concurrent 3 in one-per-step", async () => {
      const returned: string[] = [];
      const closesSlowly = async () => {
        await later(undefined, 20);
        returned.push("above is closed");
      };
      const pipeline = Yielded(
        tracked(range(Infinity)).source,
        noting<number>("above", returned, closesSlowly),
        Yielded.take(1),
        noting<number>("below", returned),
        { concurrent: [3, "one-per-step"] },
      );
      expect(await pipeline.toArray()).toEqual([1]);
      expect(returned).toEqual(["above", "above is closed", "below"]); // as `Iterator.from(…)` closes its helpers
    });

    test("with concurrent 3 in many-per-step", async () => {
      const returned: string[] = [];
      const closesSlowly = async () => {
        await later(undefined, 20);
        returned.push("above is closed");
      };
      const pipeline = Yielded(
        tracked(range(Infinity)).source,
        noting<number>("above", returned, closesSlowly),
        Yielded.take(1),
        noting<number>("below", returned),
        { concurrent: 3 },
      );
      expect(await pipeline.toArray()).toEqual([1]);
      expect(returned).toEqual(["above", "above is closed", "below"]); // as `Iterator.from(…)` closes its helpers
    });

    test("with concurrent 3 in unordered", async () => {
      const returned: string[] = [];
      const closesSlowly = async () => {
        await later(undefined, 20);
        returned.push("above is closed");
      };
      const pipeline = Yielded(
        tracked(range(Infinity)).source,
        noting<number>("above", returned, closesSlowly),
        Yielded.take(1),
        noting<number>("below", returned),
        { concurrent: [3, "unordered"] },
      );
      expect(await pipeline.toArray()).toEqual([1]);
      expect(returned).toEqual(["above", "above is closed", "below"]); // as `Iterator.from(…)` closes its helpers
    });
  });

  describe("a step that has enough closes what is above it from its own end up to the source", () => {
    const returnNotingSource = (
      returned: string[],
    ): IterableIterator<number> => {
      let n = 0;
      return {
        next: () => ({ done: false, value: ++n }),
        return() {
          returned.push("source");
          return { done: true, value: undefined };
        },
        [Symbol.iterator]() {
          return this;
        },
      };
    };

    describe("after its last item, as take(1) does", () => {
      test("one item at a time", async () => {
        const returned: string[] = [];
        const pipeline = Yielded(
          returnNotingSource(returned),
          noting<number>("first operator", returned),
          noting<number>("second operator", returned),
          Yielded.take(1),
        );
        expect(await pipeline.toArray()).toEqual([1]);
        expect(returned).toEqual([
          "second operator",
          "first operator",
          "source",
        ]);
      });

      test("with concurrent 3 in one-per-step", async () => {
        const returned: string[] = [];
        const pipeline = Yielded(
          returnNotingSource(returned),
          noting<number>("first operator", returned),
          noting<number>("second operator", returned),
          Yielded.take(1),
          { concurrent: [3, "one-per-step"] },
        );
        expect(await pipeline.toArray()).toEqual([1]);
        expect(returned).toEqual([
          "second operator",
          "first operator",
          "source",
        ]);
      });

      test("with concurrent 3 in many-per-step", async () => {
        const returned: string[] = [];
        const pipeline = Yielded(
          returnNotingSource(returned),
          noting<number>("first operator", returned),
          noting<number>("second operator", returned),
          Yielded.take(1),
          { concurrent: 3 },
        );
        expect(await pipeline.toArray()).toEqual([1]);
        expect(returned).toEqual([
          "second operator",
          "first operator",
          "source",
        ]);
      });

      test("with concurrent 3 in unordered", async () => {
        const returned: string[] = [];
        const pipeline = Yielded(
          returnNotingSource(returned),
          noting<number>("first operator", returned),
          noting<number>("second operator", returned),
          Yielded.take(1),
          { concurrent: [3, "unordered"] },
        );
        expect(await pipeline.toArray()).toEqual([1]);
        expect(returned).toEqual([
          "second operator",
          "first operator",
          "source",
        ]);
      });
    });

    describe("before any item, as take(0) does", () => {
      test("one item at a time", async () => {
        const returned: string[] = [];
        const pipeline = Yielded(
          returnNotingSource(returned),
          noting<number>("first operator", returned),
          noting<number>("second operator", returned),
          Yielded.take(0),
        );
        expect(await pipeline.toArray()).toEqual([]);
        expect(returned).toEqual([
          "second operator",
          "first operator",
          "source",
        ]);
      });

      test("with concurrent 3 in one-per-step", async () => {
        const returned: string[] = [];
        const pipeline = Yielded(
          returnNotingSource(returned),
          noting<number>("first operator", returned),
          noting<number>("second operator", returned),
          Yielded.take(0),
          { concurrent: [3, "one-per-step"] },
        );
        expect(await pipeline.toArray()).toEqual([]);
        expect(returned).toEqual([
          "second operator",
          "first operator",
          "source",
        ]);
      });

      test("with concurrent 3 in many-per-step", async () => {
        const returned: string[] = [];
        const pipeline = Yielded(
          returnNotingSource(returned),
          noting<number>("first operator", returned),
          noting<number>("second operator", returned),
          Yielded.take(0),
          { concurrent: 3 },
        );
        expect(await pipeline.toArray()).toEqual([]);
        expect(returned).toEqual([
          "second operator",
          "first operator",
          "source",
        ]);
      });

      test("with concurrent 3 in unordered", async () => {
        const returned: string[] = [];
        const pipeline = Yielded(
          returnNotingSource(returned),
          noting<number>("first operator", returned),
          noting<number>("second operator", returned),
          Yielded.take(0),
          { concurrent: [3, "unordered"] },
        );
        expect(await pipeline.toArray()).toEqual([]);
        expect(returned).toEqual([
          "second operator",
          "first operator",
          "source",
        ]);
      });
    });
  });

  describe("and a return that fails is then the caller's error", () => {
    test("one item at a time", async () => {
      const closeFailure = new Error("close");
      const failsToClose = () => Promise.reject(closeFailure);
      const pipeline = Yielded(
        tracked(range(Infinity)).source,
        noting<number>("bad", [], failsToClose),
        Yielded.take(2),
      );
      await expect(pipeline.toArray()).rejects.toBe(closeFailure);
    });

    test("with concurrent 3 in one-per-step", async () => {
      const closeFailure = new Error("close");
      const failsToClose = () => Promise.reject(closeFailure);
      const pipeline = Yielded(
        tracked(range(Infinity)).source,
        noting<number>("bad", [], failsToClose),
        Yielded.take(2),
        { concurrent: [3, "one-per-step"] },
      );
      await expect(pipeline.toArray()).rejects.toBe(closeFailure);
    });

    test("with concurrent 3 in many-per-step", async () => {
      const closeFailure = new Error("close");
      const failsToClose = () => Promise.reject(closeFailure);
      const pipeline = Yielded(
        tracked(range(Infinity)).source,
        noting<number>("bad", [], failsToClose),
        Yielded.take(2),
        { concurrent: 3 },
      );
      await expect(pipeline.toArray()).rejects.toBe(closeFailure);
    });

    test("with concurrent 3 in unordered", async () => {
      const closeFailure = new Error("close");
      const failsToClose = () => Promise.reject(closeFailure);
      const pipeline = Yielded(
        tracked(range(Infinity)).source,
        noting<number>("bad", [], failsToClose),
        Yielded.take(2),
        { concurrent: [3, "unordered"] },
      );
      await expect(pipeline.toArray()).rejects.toBe(closeFailure);
    });
  });

  describe("the reader's return() waits for one that was told the end already", () => {
    test("one item at a time", async () => {
      let closed = false;
      const closesSlowly = async () => {
        await later(undefined, 20);
        closed = true;
      };
      const pipeline = Yielded(
        [1],
        noting<number>("slow", [], closesSlowly),
        Yielded.map((n) => later(n, 10)),
      );
      expect(await pipeline.next()).toEqual({ done: false, value: 1 });
      await pipeline.return();
      expect(closed).toBe(true);
    });

    test("with concurrent 3 in one-per-step", async () => {
      let closed = false;
      const closesSlowly = async () => {
        await later(undefined, 20);
        closed = true;
      };
      const pipeline = Yielded(
        [1],
        noting<number>("slow", [], closesSlowly),
        Yielded.map((n) => later(n, 10)),
        { concurrent: [3, "one-per-step"] },
      );
      expect(await pipeline.next()).toEqual({ done: false, value: 1 });
      await pipeline.return();
      expect(closed).toBe(true);
    });

    test("with concurrent 3 in many-per-step", async () => {
      let closed = false;
      const closesSlowly = async () => {
        await later(undefined, 20);
        closed = true;
      };
      const pipeline = Yielded(
        [1],
        noting<number>("slow", [], closesSlowly),
        Yielded.map((n) => later(n, 10)),
        { concurrent: 3 },
      );
      expect(await pipeline.next()).toEqual({ done: false, value: 1 });
      await pipeline.return();
      expect(closed).toBe(true);
    });

    test("with concurrent 3 in unordered", async () => {
      let closed = false;
      const closesSlowly = async () => {
        await later(undefined, 20);
        closed = true;
      };
      const pipeline = Yielded(
        [1],
        noting<number>("slow", [], closesSlowly),
        Yielded.map((n) => later(n, 10)),
        { concurrent: [3, "unordered"] },
      );
      expect(await pipeline.next()).toEqual({ done: false, value: 1 });
      await pipeline.return();
      expect(closed).toBe(true);
    });
  });

  describe("a callback that fails while the reader holds an item, and the reader then leaves: the source is closed", () => {
    const failAtItem2 = async (n: number) => {
      await later(undefined, n === 1 ? 0 : 5);
      if (n === 2) throw new Error("item 2");
      return n;
    };
    const readOneAndLeave = async (pipeline: AsyncIterable<number>) => {
      for await (const _item of pipeline) {
        await later(undefined, 20); // with several items at once, item 2 fails meanwhile
        break;
      }
    };

    test("one item at a time", async () => {
      const { source, log } = tracked(range(Infinity));
      const pipeline = Yielded(source, Yielded.map(failAtItem2));
      await readOneAndLeave(pipeline);
      expect(log.closed).toBe(true);
    });

    test("with concurrent 3 in one-per-step", async () => {
      const { source, log } = tracked(range(Infinity));
      const pipeline = Yielded(source, Yielded.map(failAtItem2), {
        concurrent: [3, "one-per-step"],
      });
      await readOneAndLeave(pipeline);
      expect(log.closed).toBe(true);
    });

    test("with concurrent 3 in many-per-step", async () => {
      const { source, log } = tracked(range(Infinity));
      const pipeline = Yielded(source, Yielded.map(failAtItem2), {
        concurrent: 3,
      });
      await readOneAndLeave(pipeline);
      expect(log.closed).toBe(true);
    });

    test("with concurrent 3 in unordered", async () => {
      const { source, log } = tracked(range(Infinity));
      const pipeline = Yielded(source, Yielded.map(failAtItem2), {
        concurrent: [3, "unordered"],
      });
      await readOneAndLeave(pipeline);
      expect(log.closed).toBe(true);
    });
  });

  describe("an abort while the pipeline is closing rejects with the signal's reason at once, though the source never finishes closing", () => {
    /** Gives 1, 2 and so on, and its `return()` never answers. */
    const neverClosingSource = () => {
      let n = 0;
      return {
        next: async () => ({ done: false as const, value: ++n }),
        return: () => new Promise<IteratorResult<number>>(() => undefined),
        [Symbol.asyncIterator]() {
          return this;
        },
      };
    };

    test("one item at a time", async () => {
      const controller = new AbortController();
      const reason = new Error("abort");
      const first = Yielded(neverClosingSource(), {
        signal: controller.signal,
      }).first();
      await later(undefined, 10); // it has item 1, and waits for the source to close
      controller.abort(reason);
      await expect(first).rejects.toBe(reason);
    });

    test("with concurrent 3 in one-per-step", async () => {
      const controller = new AbortController();
      const reason = new Error("abort");
      const first = Yielded(neverClosingSource(), {
        signal: controller.signal,
        concurrent: [3, "one-per-step"],
      }).first();
      await later(undefined, 10); // it has item 1, and waits for the source to close
      controller.abort(reason);
      await expect(first).rejects.toBe(reason);
    });

    test("with concurrent 3 in many-per-step", async () => {
      const controller = new AbortController();
      const reason = new Error("abort");
      const first = Yielded(neverClosingSource(), {
        signal: controller.signal,
        concurrent: 3,
      }).first();
      await later(undefined, 10); // it has item 1, and waits for the source to close
      controller.abort(reason);
      await expect(first).rejects.toBe(reason);
    });

    test("with concurrent 3 in unordered", async () => {
      const controller = new AbortController();
      const reason = new Error("abort");
      const first = Yielded(neverClosingSource(), {
        signal: controller.signal,
        concurrent: [3, "unordered"],
      }).first();
      await later(undefined, 10); // it has item 1, and waits for the source to close
      controller.abort(reason);
      await expect(first).rejects.toBe(reason);
    });
  });

  describe("an abort after the pipeline has closed changes nothing: the resolver has given its item", () => {
    test("one item at a time", async () => {
      const controller = new AbortController();
      const { source, log } = tracked(range(Infinity));
      const first = await Yielded(source, {
        signal: controller.signal,
      }).first();
      expect(log.closed).toBe(true);
      controller.abort(new Error("abort"));
      await later(undefined, 5);
      expect(first).toBe(1);
    });

    test("with concurrent 3 in one-per-step", async () => {
      const controller = new AbortController();
      const { source, log } = tracked(range(Infinity));
      const first = await Yielded(source, {
        signal: controller.signal,
        concurrent: [3, "one-per-step"],
      }).first();
      expect(log.closed).toBe(true);
      controller.abort(new Error("abort"));
      await later(undefined, 5);
      expect(first).toBe(1);
    });

    test("with concurrent 3 in many-per-step", async () => {
      const controller = new AbortController();
      const { source, log } = tracked(range(Infinity));
      const first = await Yielded(source, {
        signal: controller.signal,
        concurrent: 3,
      }).first();
      expect(log.closed).toBe(true);
      controller.abort(new Error("abort"));
      await later(undefined, 5);
      expect(first).toBe(1);
    });

    test("with concurrent 3 in unordered", async () => {
      const controller = new AbortController();
      const { source, log } = tracked(range(Infinity));
      const first = await Yielded(source, {
        signal: controller.signal,
        concurrent: [3, "unordered"],
      }).first();
      expect(log.closed).toBe(true);
      controller.abort(new Error("abort"));
      await later(undefined, 5);
      expect(first).toBe(1);
    });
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
    const { source, log } = tracked(range(Infinity));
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
    const returned = trackedAsync(range(Infinity));
    const pipeline = Yielded(returned.source, Yielded.drop(0));
    await pipeline.next();
    expect(await pipeline.return()).toEqual({ done: true, value: undefined });
    expect(returned.log.closed).toBe(true);

    const broken = trackedAsync(range(Infinity));
    for await (const n of Yielded(broken.source)) {
      if (n === 2) break;
    }
    expect(broken.log).toEqual({ reads: 2, closed: true });

    const disposed = trackedAsync(range(Infinity));
    {
      await using scoped = Yielded(disposed.source);
      await scoped.next();
    }
    expect(disposed.log.closed).toBe(true);
  });

  describe("return() on a pipeline that was never read", () => {
    const double = (n: number) => n * 2;
    const closeCountingSource = (close: () => void = () => {}) => {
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
      const native = closeCountingSource();
      const helper = Iterator.from(native.source).map(double);
      helper.return?.();
      helper.return?.();
      expect(native.log.closes).toBe(1);

      const { source, log } = closeCountingSource();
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
      const native = closeCountingSource(fail);
      const helper = Iterator.from(native.source).map(double);
      expect(() => helper.return?.()).toThrow(failed);
      expect(helper.return?.()).toEqual({ done: true, value: undefined });

      const { source, log } = closeCountingSource(fail);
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

describe("a pipeline is read once", () => {
  const double = (n: number) => n * 2;
  const doubled = () => Yielded([1, 2, 3], Yielded.map(double));
  const alreadyRead = expect.objectContaining({
    name: "TypeError",
    message: expect.stringContaining("already read"),
  });
  const collect = async (items: AsyncIterable<number>) => {
    const seen: number[] = [];
    for await (const item of items) seen.push(item);
    return seen;
  };

  describe("a second read rejects with a TypeError, where it gave nothing before", () => {
    test("a resolver after one that read it to its end", async () => {
      const pipeline = doubled();
      expect(await pipeline.toArray()).toEqual([2, 4, 6]);
      await expect(pipeline.toArray()).rejects.toEqual(alreadyRead);
    });

    test("a resolver after one that stopped early", async () => {
      const pipeline = doubled();
      expect(await pipeline.find((n) => n === 2)).toBe(2);
      await expect(pipeline.toArray()).rejects.toEqual(alreadyRead);
    });

    test("a second for await loop", async () => {
      const pipeline = doubled();
      expect(await collect(pipeline)).toEqual([2, 4, 6]);
      await expect(collect(pipeline)).rejects.toEqual(alreadyRead);
    });

    test("a resolver after a for await loop that was left early", async () => {
      const pipeline = doubled();
      for await (const _item of pipeline) break;
      await expect(pipeline.toArray()).rejects.toEqual(alreadyRead);
    });

    test("a resolver after one that refused its argument", async () => {
      const pipeline = doubled();
      // @ts-expect-error: a predicate is a function
      await expect(pipeline.find(5)).rejects.toThrow("predicate");
      await expect(pipeline.toArray()).rejects.toEqual(alreadyRead);
    });

    test("a resolver after the caller's own return()", async () => {
      const pipeline = doubled();
      await pipeline.return();
      await expect(pipeline.toArray()).rejects.toEqual(alreadyRead);
    });

    test("a pipeline that was read, given as the source of another one: Yielded(…) throws", async () => {
      const pipeline = doubled();
      await pipeline.toArray();
      expect(() => Yielded(pipeline)).toThrow(TypeError);
    });
  });

  describe("of two resolvers called at once the first gets every item, and the second rejects", () => {
    test("one item at a time", async () => {
      const pipeline = Yielded([1, 2, 3, 4], Yielded.map(double));
      const [first, second] = await Promise.allSettled([
        pipeline.toArray(),
        pipeline.first(),
      ]);
      expect(first).toEqual({
        status: "fulfilled",
        value: [2, 4, 6, 8],
      });
      expect(second).toMatchObject({ status: "rejected", reason: alreadyRead });
    });

    test("with concurrent 3 in one-per-step", async () => {
      const pipeline = Yielded([1, 2, 3, 4], Yielded.map(double), {
        concurrent: [3, "one-per-step"],
      });
      const [first, second] = await Promise.allSettled([
        pipeline.toArray(),
        pipeline.first(),
      ]);
      expect(first).toEqual({
        status: "fulfilled",
        value: [2, 4, 6, 8],
      });
      expect(second).toMatchObject({ status: "rejected", reason: alreadyRead });
    });

    test("with concurrent 3 in many-per-step", async () => {
      const pipeline = Yielded([1, 2, 3, 4], Yielded.map(double), {
        concurrent: 3,
      });
      const [first, second] = await Promise.allSettled([
        pipeline.toArray(),
        pipeline.first(),
      ]);
      expect(first).toEqual({
        status: "fulfilled",
        value: [2, 4, 6, 8],
      });
      expect(second).toMatchObject({ status: "rejected", reason: alreadyRead });
    });

    test("with concurrent 3 in unordered", async () => {
      const pipeline = Yielded([1, 2, 3, 4], Yielded.map(double), {
        concurrent: [3, "unordered"],
      });
      const [first, second] = await Promise.allSettled([
        pipeline.toArray(),
        pipeline.first(),
      ]);
      expect(first).toEqual({
        status: "fulfilled",
        value: expect.arrayContaining([2, 4, 6, 8]),
      });
      expect(second).toMatchObject({ status: "rejected", reason: alreadyRead });
    });
  });

  describe("what a reader can still do", () => {
    test("ask for the iterator more than once before it reads", async () => {
      const pipeline = doubled();
      expect(pipeline[Symbol.asyncIterator]()).toBe(pipeline);
      expect(pipeline[Symbol.asyncIterator]()).toBe(pipeline);
      expect(await pipeline.toArray()).toEqual([2, 4, 6]);
    });

    test("take the iterator by hand, and read it with for await", async () => {
      const iterator = doubled()[Symbol.asyncIterator]();
      expect(await collect(iterator)).toEqual([2, 4, 6]);
    });

    test("read it all by hand with next()", async () => {
      const pipeline = doubled();
      expect(await pipeline.next()).toEqual({ done: false, value: 2 });
      expect(await pipeline.next()).toEqual({ done: false, value: 4 });
      expect(await pipeline.next()).toEqual({ done: false, value: 6 });
      expect(await pipeline.next()).toEqual({ done: true, value: undefined });
    });

    test("call next() and return() after the end: both answer done", async () => {
      const pipeline = doubled();
      await pipeline.toArray();
      expect(await pipeline.next()).toEqual({ done: true, value: undefined });
      expect(await pipeline.return()).toEqual({ done: true, value: undefined });
    });

    test("leave an await using block after a resolver", async () => {
      const read = async () => {
        await using pipeline = doubled();
        return await pipeline.toArray();
      };
      expect(await read()).toEqual([2, 4, 6]);
    });
  });

  describe("what it costs: a reader that reads by hand first, and then asks for the iterator", () => {
    test("pipeline.next() by hand, then a resolver for the rest rejects", async () => {
      const pipeline = doubled();
      expect(await pipeline.next()).toEqual({ done: false, value: 2 });
      await expect(pipeline.toArray()).rejects.toEqual(alreadyRead);
    });

    test("pipeline.next() by hand, then for await for the rest throws", async () => {
      const pipeline = doubled();
      expect(await pipeline.next()).toEqual({ done: false, value: 2 });
      await expect(collect(pipeline)).rejects.toEqual(alreadyRead);
    });

    test("the iterator by hand, one next(), then for await over it throws", async () => {
      const iterator = doubled()[Symbol.asyncIterator]();
      expect(await iterator.next()).toEqual({ done: false, value: 2 });
      await expect(collect(iterator)).rejects.toEqual(alreadyRead);
    });
  });

  describe("a resolver that refuses its argument", () => {
    test("closes a pipeline that nobody reads", async () => {
      const { source, log } = tracked(range(Infinity));
      source.next(); // a generator that was never started runs no `finally` block
      const pipeline = Yielded(source, Yielded.map(double));
      // @ts-expect-error: a predicate is a function
      await expect(pipeline.find(5)).rejects.toThrow(TypeError);
      expect(log.closed).toBe(true);
    });

    test("leaves a pipeline that another resolver is reading", async () => {
      const pipeline = doubled();
      const reading = pipeline.toArray();
      // @ts-expect-error: a predicate is a function
      await expect(pipeline.find(5)).rejects.toThrow(TypeError);
      expect(await reading).toEqual([2, 4, 6]);
    });
  });
});
