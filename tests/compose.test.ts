import { describe, expect, test } from "vitest";
import { Yielded, type ICreateOperator } from "../src/index.ts";
import { gathered, later, range, tracked } from "./utils.ts";

// Yielded.compose(…operators): one operator made of several.
// Most of these are about the order "unordered": `orders.test.ts` has the others.
//
// which has up to `concurrent` copies of them, each with one item at a time.

/** A mapper that takes `ms(n)` milliseconds and records how many run at once. */
function slowMapper(ms: (n: number) => number = () => 10) {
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

describe("without options", () => {
  test("gives what its operators give when they are written out", async () => {
    const operators = () =>
      [
        Yielded.map((n: number) => n + 1),
        Yielded.filter((n: number) => later(n !== 3)),
        Yielded.flatMap((n: number) => [n, n]),
        Yielded.drop<number>(1),
      ] as const;
    const source = [1, 2, 3, 4];
    const written = await Yielded(source, ...operators()).toArray();
    const composed = Yielded.compose(...operators());
    expect(written).toEqual([2, 4, 4, 5, 5]);
    // `flatMap` gives two items for one, so its `compose` needs 2 runners.
    expect(
      await Yielded(source, composed, { concurrent: 2 }).toArray(),
    ).toEqual(written);
  });

  test("has one item at a time, and reads only what is asked for", async () => {
    const { source, log } = tracked(range(Infinity));
    const { mapper, log: running } = slowMapper();
    const composed = Yielded.compose(Yielded.map(mapper), Yielded.map(mapper));
    const pipeline = Yielded(source, composed);
    expect(log.reads).toBe(0);
    expect(await pipeline.next()).toEqual({ done: false, value: 1 });
    await later(undefined, 20);
    expect(log.reads).toBe(1);
    expect(running.most).toBe(1);
    await pipeline.return();
    expect(log.closed).toBe(true);
  });
});

describe("the concurrent option of a pipeline", () => {
  test("is for all of its operators", async () => {
    const { mapper, log } = slowMapper((n) => n);
    const result = Yielded(
      [60, 20, 40, 10],
      Yielded.map(mapper),
      Yielded.take(3),
      { concurrent: [3, "unordered"] },
    ).toArray();
    // The first three to get to `take`: 10 is read when 20 is ready.
    expect(await result).toEqual([20, 10, 40]);
    expect(log.most).toBe(3);
  });

  test("counts a callback that still runs after an operator has enough", async () => {
    const running = { now: 0, most: 0 };
    const countingMapper = (ms: (n: number) => number) => async (n: number) => {
      running.most = Math.max(running.most, ++running.now);
      await later(undefined, ms(n));
      running.now--;
      return n;
    };
    const result = Yielded(
      [1, 2, 3, 4, 5, 6],
      // 2 and 3 are still in it when `take` has 1, and nobody waits for them.
      Yielded.map(countingMapper((n) => (n === 1 ? 5 : 60))),
      Yielded.take(1),
      Yielded.flatMap((n) => [n, n, n]),
      Yielded.map(countingMapper(() => 20)),
      { concurrent: 3 },
    ).toArray();
    expect(await result).toEqual([1, 1, 1]);
    // Their runners are busy until they answer: one is left for the rest.
    expect(running.most).toBe(3);
  });

  test("goes with a signal", async () => {
    const controller = new AbortController();
    const { source, log } = tracked(range(Infinity));
    const result = Yielded(
      source,
      Yielded.map((n) => later(n, 50)),
      { concurrent: [2, "unordered"], signal: controller.signal },
    ).toArray();
    setTimeout(() => controller.abort("enough"), 5);
    await expect(result).rejects.toBe("enough");
    expect(log).toEqual({ reads: 2, closed: true });
  });

  test("runs nothing before it is read, and then works ahead of the reader", async () => {
    const { source, log } = tracked(range(Infinity));
    const started: number[] = [];
    const pipeline = Yielded(
      source,
      Yielded.map((n) => {
        started.push(n);
        return later(n, 5);
      }),
      { concurrent: [3, "unordered"] },
    );
    await later(undefined, 10);
    expect(log.reads).toBe(0);
    expect(await pipeline.next()).toEqual({ done: false, value: 1 });
    await later(undefined, 20);
    // The three it can have: the one the reader has still counts.
    expect(started).toEqual([1, 2, 3]);
    await pipeline.return();
    expect(log.closed).toBe(true);
  });

  describe("of one item at a time: an operator that has enough closes the source before a later callback runs", () => {
    /** 1, 2, 3 from a source that takes 5 ms to close, and then writes "closed" to `log`. */
    const slowClosingSource = (log: string[]) =>
      (async function* () {
        try {
          yield* [1, 2, 3];
        } finally {
          await later(undefined, 5);
          log.push("closed");
        }
      })();

    test("with a concurrent that is undefined", async () => {
      const log: string[] = [];
      const result = Yielded(
        slowClosingSource(log),
        Yielded.take(2),
        Yielded.batch(() => true), // it gives its group only once there are no more items
        Yielded.tap((group) => log.push(`after ${group.join()}`)),
        { concurrent: undefined },
      );
      expect(await result.toArray()).toEqual([[1, 2]]);
      expect(log).toEqual(["closed", "after 1,2"]);
    });

    test("with concurrent 1", async () => {
      const log: string[] = [];
      const result = Yielded(
        slowClosingSource(log),
        Yielded.take(2),
        Yielded.batch(() => true), // it gives its group only once there are no more items
        Yielded.tap((group) => log.push(`after ${group.join()}`)),
        { concurrent: 1 },
      );
      expect(await result.toArray()).toEqual([[1, 2]]);
      expect(log).toEqual(["closed", "after 1,2"]);
    });

    test("with concurrent 1 in one-per-step", async () => {
      const log: string[] = [];
      const result = Yielded(
        slowClosingSource(log),
        Yielded.take(2),
        Yielded.batch(() => true), // it gives its group only once there are no more items
        Yielded.tap((group) => log.push(`after ${group.join()}`)),
        { concurrent: [1, "one-per-step"] },
      );
      expect(await result.toArray()).toEqual([[1, 2]]);
      expect(log).toEqual(["closed", "after 1,2"]);
    });
  });

  test("works with no operators, and with undefined", async () => {
    expect(
      await Yielded([1, 2], { concurrent: [2, "unordered"] }).toArray(),
    ).toEqual([1, 2]);
    expect(
      await Yielded([1, 2], Yielded.take(1), {
        concurrent: undefined,
      }).toArray(),
    ).toEqual([1]);
  });
});

describe("a composed operator", () => {
  test("starts from the beginning in each pipeline, and each time it's in one", async () => {
    const firstTwo = Yielded.compose(Yielded.take<number>(2));
    expect(
      await Yielded([1, 2, 3], firstTwo, { concurrent: 2 }).toArray(),
    ).toEqual([1, 2]);
    expect(
      await Yielded([4, 5, 6], firstTwo, { concurrent: 2 }).toArray(),
    ).toEqual([4, 5]);
    expect(
      await Yielded([7, 8, 9], firstTwo, firstTwo, { concurrent: 2 }).toArray(),
    ).toEqual([7, 8]);
  });

  test("takes no options: `concurrent` is the pipeline's", () => {
    const untypedCompose = Yielded.compose as (...rest: unknown[]) => unknown;
    const double = Yielded.map((n: number) => n * 2);
    expect(() => untypedCompose(double, { concurrent: 2 })).toThrow(TypeError);
    expect(() => untypedCompose(double, { concurrent: 2 })).toThrow(
      "it takes only operators",
    );
    expect(() => untypedCompose(double, undefined)).toThrow(TypeError);
  });

  test("is run by a pipeline, and can't be created by itself", () => {
    const composed = Yielded.compose(Yielded.map((n: number) => n * 2));
    expect(() => composed()).toThrow("is run by the pipeline it is in");
  });

  test("takes arguments from a function around it", async () => {
    const multiplesOf = (n: number) =>
      Yielded.compose(
        Yielded.map((item: number) => item * n),
        Yielded.filter((item) => item % 2 === 0),
      );
    expect(await Yielded([1, 2], multiplesOf(3)).toArray()).toEqual([6]);
    expect(await Yielded([1, 2], multiplesOf(2)).toArray()).toEqual([2, 4]);
  });
});

describe("a callback's Promise in a concurrent one", () => {
  test("gives each item as it settles, not in the source's order", async () => {
    const { mapper } = slowMapper((n) => n);
    const result = Yielded([30, 10, 20], Yielded.compose(Yielded.map(mapper)), {
      concurrent: [3, "unordered"],
    }).toArray();
    expect(await result).toEqual([10, 20, 30]);
  });

  test("has up to `count` items in flight at once", async () => {
    const { mapper, log } = slowMapper();
    const result = Yielded(
      [1, 2, 3, 4, 5, 6, 7],
      Yielded.compose(Yielded.map(mapper)),
      { concurrent: [3, "unordered"] },
    ).toArray();
    expect((await result).toSorted()).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(log.most).toBe(3);
  });

  test("starts the next item as soon as one settles", async () => {
    const { mapper, log } = slowMapper((n) => (n === 1 ? 40 : 5));
    const result = Yielded([1, 2, 3, 4], Yielded.compose(Yielded.map(mapper)), {
      concurrent: [2, "unordered"],
    }).toArray();
    expect(await result).toEqual([2, 3, 4, 1]);
    expect(log.most).toBe(2);
  });

  test("outside concurrent, one Promise is awaited at a time, in order", async () => {
    const { mapper, log } = slowMapper((n) => 10 - n);
    const result = Yielded([1, 2, 3], Yielded.map(mapper)).toArray();
    expect(await result).toEqual([1, 2, 3]);
    expect(log.most).toBe(1);
  });

  test("reads the source no more than `count` items ahead", async () => {
    const { source, log } = tracked(range(Infinity));
    const { mapper } = slowMapper();
    const result = Yielded(
      source,
      Yielded.compose(Yielded.map(mapper)),
      Yielded.take(1),
      { concurrent: 2 },
    ).toArray();
    expect(await result).toEqual([1]);
    // The pipeline holds 2 items, and `take` has enough with the first.
    expect(log).toEqual({ reads: 2, closed: true });
  });

  test("`count` is for the block, however many of its operators give a Promise", async () => {
    const { mapper, log } = slowMapper((n) => 5 + n);
    const result = Yielded(
      [1, 2, 3, 4, 5, 6],
      Yielded.compose(
        Yielded.map(mapper),
        Yielded.filter((n) => n !== 3),
        Yielded.map(mapper),
      ),
      { concurrent: [2, "unordered"] },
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
      Yielded.compose(Yielded.map(step("first")), Yielded.map(step("second"))),
      { concurrent: [2, "unordered"] },
    ).consume();
    expect(order).toEqual(["first 5", "second 5", "first 40", "second 40"]);
  });

  test("works over an async source", async () => {
    const asyncSource = (async function* () {
      yield 30;
      yield 10;
      yield 20;
    })();
    const { mapper, log } = slowMapper((n) => n);
    const result = Yielded(asyncSource, Yielded.compose(Yielded.map(mapper)), {
      concurrent: [3, "unordered"],
    }).toArray();
    expect(await result).toEqual([10, 20, 30]);
    expect(log.most).toBe(3);
  });
});

describe("a concurrent block", () => {
  test("gives what its operators give, with and without a Promise", async () => {
    const result = Yielded([1, 2], Yielded.compose(Yielded.map((n) => n * 2)), {
      concurrent: [3, "unordered"],
    }).toArray();
    expect(await result).toEqual([2, 4]);
    const awaited = await Yielded(
      [1, 2],
      Yielded.compose(Yielded.map((n) => later(n * 2))),
      { concurrent: [3, "unordered"] },
    ).toArray();
    expect(awaited.toSorted((a, b) => a - b)).toEqual([2, 4]);
  });

  test("gives what its copies hold together when the source ends", async () => {
    const { mapper } = slowMapper((n) => n);
    const result = Yielded(
      [30, 10, 20],
      Yielded.compose(Yielded.map(mapper), gathered<number>()),
      { concurrent: [3, "unordered"] },
    ).toArray();
    expect(await result).toEqual([[10, 20, 30]]);
  });

  describe("runs a callback that gives a Promise concurrently", () => {
    test("the callback of a filter", async () => {
      const { mapper, log } = slowMapper();
      const result = Yielded(
        [1, 2, 3, 4, 5, 6],
        Yielded.compose(Yielded.filter(mapper)),
        { concurrent: [3, "unordered"] },
      ).toArray();
      expect((await result).toSorted()).toEqual([1, 2, 3, 4, 5, 6]);
      expect(log.most).toBe(3);
    });

    test("the callback of a tap", async () => {
      const { mapper, log } = slowMapper();
      const result = Yielded(
        [1, 2, 3, 4, 5, 6],
        Yielded.compose(Yielded.tap(mapper)),
        { concurrent: [3, "unordered"] },
      ).toArray();
      expect((await result).toSorted()).toEqual([1, 2, 3, 4, 5, 6]);
      expect(log.most).toBe(3);
    });
  });

  test("gives the items an async filter keeps, as it answers", async () => {
    const result = Yielded(
      [40, 15, 20, 5],
      Yielded.compose(Yielded.filter((n) => later(n !== 20, n))),
      { concurrent: [4, "unordered"] },
    ).toArray();
    expect(await result).toEqual([5, 15, 40]);
  });

  test("its copies share a take, which gives the first items that get to it", async () => {
    const { source, log } = tracked(range(Infinity));
    const { mapper } = slowMapper();
    const result = Yielded(
      source,
      Yielded.compose(Yielded.map(mapper), Yielded.take(2)),
      { concurrent: [3, "unordered"] },
    ).toArray();
    expect((await result).toSorted()).toEqual([1, 2]);
    // One for each of the three, and at most one that was asked for before
    // `take` had its two. None once it has returned.
    expect(log.reads).toBeLessThanOrEqual(4);
    await later(undefined, 30);
    expect(log.reads).toBeLessThanOrEqual(4);
    expect(log.closed).toBe(true);
  });

  test("with nothing to await runs every item through one copy", async () => {
    const result = Yielded(
      ["a", "b", "c"],
      Yielded.compose(Yielded.map((text, index) => `${index}:${text}`)),
      { concurrent: [3, "unordered"] },
    ).toArray();
    expect(await result).toEqual(["0:a", "1:b", "2:c"]);
  });

  test("is one operator, which pulls the ones before it", async () => {
    const { source, log } = tracked(range(Infinity));
    const result = Yielded(
      source,
      Yielded.map((n) => n * 10),
      Yielded.compose(Yielded.map(later)),
      Yielded.take(3),
      { concurrent: 2 },
    ).toArray();
    expect((await result).toSorted((a, b) => a - b)).toEqual([10, 20, 30]);
    expect(log.closed).toBe(true);
  });

  test("with take(0) after it, nothing is pulled from the source", async () => {
    const { source, log } = tracked(range(Infinity));
    const result = Yielded(
      source,
      Yielded.compose(Yielded.map(later)),
      Yielded.take(0),
      { concurrent: 2 },
    ).toArray();
    expect(await result).toEqual([]);
    expect(log.reads).toBe(0);
  });

  describe("the pipeline around it throws a RangeError at once", () => {
    test("for a count of 0", () => {
      const createPipeline = () =>
        Yielded([], Yielded.compose(Yielded.take(1)), { concurrent: 0 });
      expect(createPipeline).toThrow(RangeError);
      expect(createPipeline).toThrow("{ concurrent }");
    });

    test("for a count below 0", () => {
      const createPipeline = () =>
        Yielded([], Yielded.compose(Yielded.take(1)), { concurrent: -1 });
      expect(createPipeline).toThrow(RangeError);
      expect(createPipeline).toThrow("{ concurrent }");
    });

    test("for a count that is no whole number", () => {
      const createPipeline = () =>
        Yielded([], Yielded.compose(Yielded.take(1)), { concurrent: 1.5 });
      expect(createPipeline).toThrow(RangeError);
      expect(createPipeline).toThrow("{ concurrent }");
    });

    test("for a count above 50", () => {
      const createPipeline = () =>
        Yielded([], Yielded.compose(Yielded.take(1)), { concurrent: 51 });
      expect(createPipeline).toThrow(RangeError);
      expect(createPipeline).toThrow("{ concurrent }");
    });

    test("for a count of NaN", () => {
      const createPipeline = () =>
        Yielded([], Yielded.compose(Yielded.take(1)), { concurrent: NaN });
      expect(createPipeline).toThrow(RangeError);
      expect(createPipeline).toThrow("{ concurrent }");
    });
  });

  test("with a count of 1 keeps the source's order", async () => {
    const { mapper, log } = slowMapper((n) => 10 - n);
    const result = Yielded([1, 2, 3], Yielded.compose(Yielded.map(mapper)), {
      concurrent: 1,
    }).toArray();
    expect(await result).toEqual([1, 2, 3]);
    expect(log.most).toBe(1);
  });
});

describe("the copies of a block share what an operator remembers", () => {
  const source = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  // Later items are often ready before earlier ones.
  const unevenDelayOperator = () =>
    Yielded.map((n: number) => later(n, n % 3 === 1 ? 20 : 4));
  const sorted = (items: number[]) => items.toSorted((a, b) => a - b);

  test("in a block", async () => {
    const run = (operator: ICreateOperator<any>) =>
      Yielded(source, Yielded.compose(unevenDelayOperator(), operator), {
        concurrent: 2,
      }).toArray();
    expect(await run(Yielded.take(2))).toHaveLength(2);
    expect(sorted(await run(Yielded.drop(2)))).toEqual([3, 4, 5, 6, 7, 8, 9]);
    expect(await run(Yielded.dropLast(2))).toHaveLength(7);
    expect(sorted(await run(Yielded.map((_item, index) => index)))).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8,
    ]);
    expect(
      await run(Yielded.mapPairwise((a: number, b: number) => [a, b])),
    ).toHaveLength(8);
  });

  test("in a block in a block", async () => {
    const run = (operator: ICreateOperator<any>) =>
      Yielded(
        source,
        Yielded.compose(Yielded.compose(unevenDelayOperator(), operator)),
        {
          concurrent: 2,
        },
      ).toArray();
    expect(await run(Yielded.take(2))).toHaveLength(2);
    expect(sorted(await run(Yielded.drop(2)))).toEqual([3, 4, 5, 6, 7, 8, 9]);
    expect(await run(Yielded.dropLast(2))).toHaveLength(7);
    expect(sorted(await run(Yielded.map((_item, index) => index)))).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8,
    ]);
    expect(
      await run(Yielded.mapPairwise((a: number, b: number) => [a, b])),
    ).toHaveLength(8);
  });
});

describe("a composed operator among a pipeline's own operators", () => {
  const failAtNine = (n: number) => {
    if (n === 9) throw new Error("failed at 9");
    return n;
  };
  /** Reads `pipeline` until it fails at 9, and gives what the reader got before that. */
  const givenBeforeItFails = async <T>(pipeline: AsyncIterable<T>) => {
    const given: T[] = [];
    const reading = (async () => {
      for await (const item of pipeline) given.push(item);
    })();
    await expect(reading).rejects.toThrow("failed at 9");
    return given;
  };
  const eachWithItsIndex = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => [n, n - 1]); // what the items before 9 give

  // The table these tests were written out of also had a count for the
  // composed operator, which `compose` never got: it takes no options. So the
  // three tests of each setting run the same pipeline, as its rows did.
  describe("an error in one stops the pipeline at once: an item still in a later callback is not given", () => {
    describe("with concurrent 3 in many-per-step", () => {
      test("in the row for a composed operator with one item at a time", async () => {
        const result = Yielded(
          [1, 2, 3, 4, 5, 6, 7, 8, 9],
          Yielded.compose(Yielded.map(failAtNine)),
          Yielded.map((n: number, index) => later([n, index])),
          { concurrent: [3, "many-per-step"] },
        );
        const given = await givenBeforeItFails(result);
        expect(given).toEqual(eachWithItsIndex.slice(0, given.length)); // in the source's order, with none left out
        expect(given.length).toBeLessThan(8); // 8 was still in the callback after it when 9 failed
      });

      test("in the row for a composed operator with concurrent 3 in many-per-step", async () => {
        const result = Yielded(
          [1, 2, 3, 4, 5, 6, 7, 8, 9],
          Yielded.compose(Yielded.map(failAtNine)),
          Yielded.map((n: number, index) => later([n, index])),
          { concurrent: [3, "many-per-step"] },
        );
        const given = await givenBeforeItFails(result);
        expect(given).toEqual(eachWithItsIndex.slice(0, given.length)); // in the source's order, with none left out
        expect(given.length).toBeLessThan(8); // 8 was still in the callback after it when 9 failed
      });

      test("in the row for a composed operator with concurrent 3 in one-per-step", async () => {
        const result = Yielded(
          [1, 2, 3, 4, 5, 6, 7, 8, 9],
          Yielded.compose(Yielded.map(failAtNine)),
          Yielded.map((n: number, index) => later([n, index])),
          { concurrent: [3, "many-per-step"] },
        );
        const given = await givenBeforeItFails(result);
        expect(given).toEqual(eachWithItsIndex.slice(0, given.length)); // in the source's order, with none left out
        expect(given.length).toBeLessThan(8); // 8 was still in the callback after it when 9 failed
      });
    });

    describe("with concurrent 3 in one-per-step", () => {
      test("in the row for a composed operator with one item at a time", async () => {
        const result = Yielded(
          [1, 2, 3, 4, 5, 6, 7, 8, 9],
          Yielded.compose(Yielded.map(failAtNine)),
          Yielded.map((n: number, index) => later([n, index])),
          { concurrent: [3, "one-per-step"] },
        );
        const given = await givenBeforeItFails(result);
        expect(given).toEqual(eachWithItsIndex.slice(0, given.length)); // in the source's order, with none left out
        expect(given.length).toBeLessThan(8); // 8 was still in the callback after it when 9 failed
      });

      test("in the row for a composed operator with concurrent 3 in many-per-step", async () => {
        const result = Yielded(
          [1, 2, 3, 4, 5, 6, 7, 8, 9],
          Yielded.compose(Yielded.map(failAtNine)),
          Yielded.map((n: number, index) => later([n, index])),
          { concurrent: [3, "one-per-step"] },
        );
        const given = await givenBeforeItFails(result);
        expect(given).toEqual(eachWithItsIndex.slice(0, given.length)); // in the source's order, with none left out
        expect(given.length).toBeLessThan(8); // 8 was still in the callback after it when 9 failed
      });

      test("in the row for a composed operator with concurrent 3 in one-per-step", async () => {
        const result = Yielded(
          [1, 2, 3, 4, 5, 6, 7, 8, 9],
          Yielded.compose(Yielded.map(failAtNine)),
          Yielded.map((n: number, index) => later([n, index])),
          { concurrent: [3, "one-per-step"] },
        );
        const given = await givenBeforeItFails(result);
        expect(given).toEqual(eachWithItsIndex.slice(0, given.length)); // in the source's order, with none left out
        expect(given.length).toBeLessThan(8); // 8 was still in the callback after it when 9 failed
      });
    });
  });

  test("with one item at a time, an error in one comes after every item before it", async () => {
    const result = Yielded(
      [1, 2, 3, 4, 5, 6, 7, 8, 9],
      Yielded.compose(Yielded.map(failAtNine)),
      Yielded.map((n: number, index) => later([n, index])),
    );
    expect(await givenBeforeItFails(result)).toEqual(eachWithItsIndex); // 9 is read only once 8 was given
  });

  test("an error before it stops the pipeline at once: the item it still has is not given", async () => {
    const result = Yielded(
      [1, 2, 3, 4, 5, 6, 7, 8, 9],
      Yielded.map(failAtNine),
      Yielded.compose(Yielded.map((n: number) => later(n, 5))), // 8 is still in it when 9 fails before it
      { concurrent: 2 },
    );
    expect(await givenBeforeItFails(result)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  test("with one item at a time, nothing in it begins before it's asked for", async () => {
    const { source, log } = tracked(range(Infinity));
    const pipeline = Yielded(
      source,
      Yielded.compose(Yielded.map((n: number) => n * 2)),
      Yielded.map((n) => n + 1),
      Yielded.compose(Yielded.take(2)),
    );
    expect(await pipeline.next()).toEqual({ done: false, value: 3 });
    expect(log.reads).toBe(1);
    expect(await pipeline.next()).toEqual({ done: false, value: 5 });
    expect(log.reads).toBe(2);
    expect(await pipeline.next()).toEqual({ done: true, value: undefined });
    expect(log).toEqual({ reads: 2, closed: true });
  });

  test("an operator after it that has enough stops it, and closes the source", async () => {
    const { source, log } = tracked(range(Infinity));
    const started: number[] = [];
    const result = Yielded(
      source,
      Yielded.compose(
        Yielded.map(async (n: number) => {
          started.push(n);
          return later(n, 5);
        }),
      ),
      Yielded.take(2),
      { concurrent: 2 },
    );
    expect(await result.toArray()).toHaveLength(2);
    expect(log.closed).toBe(true);
    const startedThen = started.length;
    await later(undefined, 20);
    expect(started).toHaveLength(startedThen);
  });

  test("with one runner, an item is through the block before the next one is begun", async () => {
    const running = { filter: 0, fetch: 0, map: 0 };
    const most = { own: 0, fetch: 0 };
    const order: string[] = [];
    const step =
      <T>(name: keyof typeof running, to: (n: number) => T) =>
      async (n: number) => {
        order.push(`${name} ${n}`);
        running[name]++;
        most.own = Math.max(most.own, running.filter + running.map);
        most.fetch = Math.max(most.fetch, running.fetch);
        await later(undefined, 3);
        running[name]--;
        return to(n);
      };
    // The runner stays with the block while it has an item, so it filters
    // nothing meanwhile.
    const result = Yielded(
      [1, 2, 3],
      Yielded.filter(step("filter", () => true)),
      Yielded.compose(Yielded.map(step("fetch", (n) => n * 10))),
      Yielded.map(step("map", (n) => n + 1)),
    );
    expect(await result.toArray()).toEqual([11, 21, 31]);
    expect(most).toEqual({ own: 1, fetch: 1 });
    expect(order).toEqual([
      "filter 1",
      "fetch 1",
      "map 10",
      "filter 2",
      "fetch 2",
      "map 20",
      "filter 3",
      "fetch 3",
      "map 30",
    ]);
  });

  describe("flat and flatMap, which give more items than they get, in a block that one runner runs", () => {
    // The block has the second item while the first still needs a call after
    // it, which the lone runner makes (`runOnePerStep` in
    // `runners/`).
    const twoForOneOperator = () => Yielded.flatMap((n: number) => [n, n * 10]);
    const flatOperator = () => Yielded.flat<number[]>();
    const slowOperator = () => Yielded.map((n: number) => later(n, 2));

    test("give all their items, with operators after the block", async () => {
      const result = Yielded(
        [1, 2],
        Yielded.compose(twoForOneOperator()),
        slowOperator(),
        slowOperator(),
      );
      expect(await result.toArray()).toEqual([1, 10, 2, 20]);
      const flattened = Yielded(
        [[1], [2, 3]],
        Yielded.compose(flatOperator()),
        slowOperator(),
        slowOperator(),
      );
      expect(await flattened.toArray()).toEqual([1, 2, 3]);
    });

    test("give them one at a time to the operators after the block", async () => {
      const order: string[] = [];
      const notedOperator = (name: string) =>
        Yielded.map(async (n: number) => {
          order.push(`${name} ${n}`);
          return later(n, 2);
        });
      const result = Yielded(
        [1],
        Yielded.compose(twoForOneOperator()),
        notedOperator("first"),
        notedOperator("second"),
      );
      expect(await result.toArray()).toEqual([1, 10]);
      expect(order).toEqual(["first 1", "second 1", "first 10", "second 10"]);
    });

    test("give them in a block in a block, whoever runs the outer one", async () => {
      const inner = () => Yielded.compose(twoForOneOperator());
      const alone = Yielded(
        [1, 2],
        Yielded.compose(inner()),
        slowOperator(),
        slowOperator(),
      );
      expect(await alone.toArray()).toEqual([1, 10, 2, 20]);
      const withTwo = Yielded(
        [1, 2],
        Yielded.compose(inner()),
        slowOperator(),
        slowOperator(),
        { concurrent: 2 },
      );
      expect(await withTwo.toArray()).toEqual([1, 10, 2, 20]);
    });

    test('give them in an "unordered" pipeline, where each runner has its own copy of the block', async () => {
      const result = Yielded(
        [1, 2],
        Yielded.compose(twoForOneOperator()),
        slowOperator(),
        {
          concurrent: [3, "unordered"],
        },
      );
      const numerically = (a: number, b: number) => a - b;
      expect((await result.toArray()).toSorted(numerically)).toEqual([
        1, 2, 10, 20,
      ]);
    });

    test("run in a block that 2 runners run, with operators after it", async () => {
      const result = Yielded(
        [1, 2],
        Yielded.compose(twoForOneOperator()),
        slowOperator(),
        slowOperator(),
        { concurrent: 2 },
      );
      expect(await result.toArray()).toEqual([1, 10, 2, 20]);
      const nested = Yielded(
        [[1], [2, 3]],
        Yielded.compose(Yielded.compose(flatOperator())),
        slowOperator(),
        slowOperator(),
        { concurrent: 2 },
      );
      expect(await nested.toArray()).toEqual([1, 2, 3]);
    });
  });

  test("with one runner, the items `flatMap` gives before a block go through it one at a time", async () => {
    // The runner has the first. The second waits where it is until the
    // runner is back, or it would be in the block while the first needs it.
    const order: string[] = [];
    const notedOperator = (name: string) =>
      Yielded.map(async (n: number) => {
        order.push(`${name} ${n}`);
        return later(n, 2);
      });
    const result = Yielded(
      [1],
      Yielded.flatMap((n: number) => [n, n + 1, n + 2]),
      Yielded.compose(notedOperator("in the block")),
      notedOperator("after"),
      notedOperator("last"),
    );
    expect(await result.toArray()).toEqual([1, 2, 3]);
    expect(order).toEqual(
      [1, 2, 3].flatMap((n) => [
        `in the block ${n}`,
        `after ${n}`,
        `last ${n}`,
      ]),
    );
  });

  test("with one runner, a block with `batch` gives its last group at the end of the source", async () => {
    // The group before it is out by the time the end is looked for, so the
    // block has only the last one, and the runner takes it.
    const slowOperator = () =>
      Yielded.map((group: number[]) => later(group, 2));
    const inPairs = () =>
      Yielded.compose(Yielded.batch((group: number[]) => group.length < 2));
    expect(
      await Yielded(
        [1, 2, 3],
        inPairs(),
        slowOperator(),
        slowOperator(),
      ).toArray(),
    ).toEqual([[1, 2], [3]]);
    // And in a block that one runner runs, inside a pipeline with two.
    const inner = Yielded.compose(inPairs(), slowOperator(), slowOperator());
    expect(
      await Yielded([1, 2, 3], inner, slowOperator(), {
        concurrent: [2, "one-per-step"],
      }).toArray(),
    ).toEqual([[1, 2], [3]]);
  });

  describe("with one runner, a block that holds a group `batch` gave at the end of the source", () => {
    // That group is an item no call brought. The one ahead of it can still
    // need a call, which only the runner that stays with the block can make.
    test("lets the group ahead of it get its calls after the block", async () => {
      const order: string[] = [];
      const notedOperator = (name: string) =>
        Yielded.map(async (groups: number[][]) => {
          order.push(`${name} ${JSON.stringify(groups)}`);
          return later(groups, 2);
        });
      // `batch` gives a group when the next item comes. So [[1, 2], [3, 4]]
      // leaves the block when [5] gets to it, at the end of the source, and
      // the block has [[5]] to give when it gets the end right after.
      const result = Yielded(
        [1, 2, 3, 4, 5],
        Yielded.batch((group: number[]) => group.length < 2),
        Yielded.compose(Yielded.batch((group: number[][]) => group.length < 2)),
        notedOperator("first"),
        notedOperator("second"),
      );
      expect(await result.toArray()).toEqual([
        [
          [1, 2],
          [3, 4],
        ],
        [[5]],
      ]);
      expect(order).toEqual([
        "first [[1,2],[3,4]]",
        "second [[1,2],[3,4]]",
        "first [[5]]",
        "second [[5]]",
      ]);
    });

    test("lets it through operators that make no call", async () => {
      const batchOfOne = <T>() => Yielded.batch<T>(() => false);
      const result = Yielded(
        [1, 2, 3],
        Yielded.compose(batchOfOne<number>(), batchOfOne<number[]>()),
        batchOfOne<number[][]>(),
        Yielded.batch<number[][][]>(() => true),
      );
      expect(await result.toArray()).toEqual([[[[[1]]], [[[2]]], [[[3]]]]]);
    });

    test("reads no new item, and calls nothing before the block, meanwhile", async () => {
      const { source, log } = tracked([1, 2, 3, 4]);
      const reads: number[] = [];
      const result = Yielded(
        source,
        Yielded.compose(
          Yielded.batch((group: number[]) => group.length < 2),
          Yielded.map((group: number[]) => later(group, 5)),
        ),
        Yielded.map(async (group: number[]) => {
          reads.push(log.reads);
          return later(group, 5);
        }),
      );
      expect(await result.toArray()).toEqual([
        [1, 2],
        [3, 4],
      ]);
      // [1, 2] leaves `batch` when 3 is read. It is in the block's `map` for
      // 5 ms after that, and 4 isn't read meanwhile. [3, 4] comes at the end.
      expect(reads).toEqual([3, 4]);
    });
  });

  test("the pipeline's own operators before and after it share the pipeline's count", async () => {
    const own = { running: 0, most: 0 };
    const countingOperator = () =>
      Yielded.map(async (n: number) => {
        own.most = Math.max(own.most, ++own.running);
        await later(undefined, 5);
        own.running--;
        return n;
      });
    for (const order of ["many-per-step", "unordered"] as const) {
      own.most = 0;
      const result = Yielded(
        Array.from({ length: 30 }, (_, index) => index),
        countingOperator(),
        Yielded.compose(Yielded.map((n) => later(n, 3))),
        countingOperator(),
        { concurrent: [5, order] },
      );
      expect(await result.toArray()).toHaveLength(30);
      expect(own.most).toBe(5);
    }
  });
});

describe("an error in a concurrent one", () => {
  const error = new Error("rejected");

  test("stops the pipeline at once: an item that got ready in the same moment is not given", async () => {
    const gate = later(undefined, 5);
    const pipeline = Yielded(
      [1, 2],
      Yielded.compose(
        Yielded.map(async (n: number) => {
          await gate;
          if (n === 2) throw error;
          return n;
        }),
      ),
      { concurrent: [2, "unordered"] },
    );
    await expect(pipeline.next()).rejects.toBe(error); // item 1 was ready, and the reader had not got it yet
  });

  test("rejects the resolver, closes the source and starts nothing more", async () => {
    const { source, log } = tracked(range(Infinity));
    const started: number[] = [];
    const result = Yielded(
      source,
      Yielded.compose(
        Yielded.map((n) => {
          started.push(n);
          return n === 2 ? Promise.reject(error) : later(n, 20);
        }),
      ),
      { concurrent: [2, "unordered"] },
    ).toArray();
    await expect(result).rejects.toBe(error);
    expect(log.closed).toBe(true);
    await later(undefined, 40);
    expect(started).toEqual([1, 2]);
  });

  test("a source that fails isn't taken for one that ended", async () => {
    const groups: number[][] = [];
    const failingSource = (function* () {
      yield 1;
      throw error;
    })();
    const result = Yielded(
      failingSource,
      Yielded.compose(
        Yielded.compose(
          gathered<number>(),
          Yielded.tap((group) => groups.push(group)),
        ),
      ),
      { concurrent: 2 },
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
        Yielded.compose(
          Yielded.map((n) => later(n, n).then(() => Promise.reject(error))),
        ),
        { concurrent: [3, "unordered"] },
      ).toArray();
      await expect(result).rejects.toBe(error);
      await later(undefined, 20);
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  test("a callback that throws rejects the resolver and closes the source", async () => {
    const { source, log } = tracked(range(Infinity));
    const result = Yielded(
      source,
      Yielded.compose(
        Yielded.map((n) => later(n)),
        Yielded.map((n) => {
          if (n === 2) throw error;
          return n;
        }),
      ),
      { concurrent: [2, "unordered"] },
    ).toArray();
    await expect(result).rejects.toBe(error);
    expect(log.closed).toBe(true);
  });
});

describe("an error before a composed operator that takes 2", () => {
  test("is the caller's when its item was begun ahead, before the end came out of that operator", async () => {
    // `take(2)` is in a composed operator inside another, and items 1 and 2
    // are still in the callback after it when item 3, begun ahead, fails.
    // One item at a time gives [1, 2]: it never reads item 3.
    const result = Yielded(
      [1, 2, 3, 4, 5, 6],
      Yielded.compose(
        Yielded.map((n: number) => {
          if (n === 3) throw new Error("failed at 3");
          return n;
        }),
      ),
      Yielded.compose(
        Yielded.compose(
          Yielded.take<number>(2),
          Yielded.map((n: number) => later(n, 5)),
        ),
        Yielded.compose(Yielded.map((n: number) => n)),
      ),
      { concurrent: [2, "one-per-step"] },
    );
    await expect(result.toArray()).rejects.toThrow("failed at 3");
  });
});
