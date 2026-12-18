import { describe, expect, test } from "vitest";
import { Yielded, type ICreateOperator } from "../src/index.ts";
import { gathered, later, tracked } from "./utils.ts";

// Yielded.compose(…operators, { concurrent }): one operator made of several.
// Most of these are about the order "unordered": `orders.test.ts` has the others.
//
// which has up to `concurrent` copies of them, each with one item at a time.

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

describe("without options", () => {
  test("gives what its operators give when they are written out", async () => {
    const operators = () =>
      [
        Yielded.map((n: number) => n + 1),
        Yielded.resolve(Yielded.filter((n: number) => later(n !== 3))),
        Yielded.flatMap((n: number) => [n, n]),
        Yielded.drop<number>(1),
      ] as const;
    const source = [1, 2, 3, 4];
    const written = await Yielded(source, ...operators()).toArray();
    const composed = Yielded.compose(...operators());
    expect(written).toEqual([2, 4, 4, 5, 5]);
    expect(await Yielded(source, composed).toArray()).toEqual(written);
  });

  test("has one item at a time, and reads only what is asked for", async () => {
    const { source, log } = tracked();
    const { mapper, log: running } = slow();
    const composed = Yielded.compose(
      Yielded.resolve(Yielded.map(mapper)),
      Yielded.resolve(Yielded.map(mapper)),
    );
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
    const { mapper, log } = slow((n) => n);
    const result = Yielded(
      [60, 20, 40, 10],
      Yielded.resolve(Yielded.map(mapper)),
      Yielded.take(3),
      { concurrent: [3, "unordered"] },
    ).toArray();
    // The first three to get to `take`: 10 is read when 20 is ready.
    expect(await result).toEqual([20, 10, 40]);
    expect(log.most).toBe(3);
  });

  test("goes with a signal", async () => {
    const controller = new AbortController();
    const { source, log } = tracked();
    const result = Yielded(
      source,
      Yielded.resolve(Yielded.map((n) => later(n, 50))),
      { concurrent: [2, "unordered"], signal: controller.signal },
    ).toArray();
    setTimeout(() => controller.abort("enough"), 5);
    await expect(result).rejects.toBe("enough");
    expect(log).toEqual({ reads: 2, closed: true });
  });

  test("runs nothing before it is read, and then works ahead of the reader", async () => {
    const { source, log } = tracked();
    const started: number[] = [];
    const pipeline = Yielded(
      source,
      Yielded.resolve(
        Yielded.map((n) => {
          started.push(n);
          return later(n, 5);
        }),
      ),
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

  test.each([undefined, 1, [1, "one-per-step"]] as const)(
    "with %j an operator that has enough closes the source before a later callback runs",
    async (concurrent) => {
      const log: string[] = [];
      const source = (async function* () {
        try {
          yield* [1, 2, 3];
        } finally {
          await later(undefined, 5);
          log.push("closed");
        }
      })();
      const result = Yielded(
        source,
        Yielded.take(2),
        // It gives its group only once there are no more items.
        Yielded.batch(() => true),
        Yielded.tap((group) => log.push(`after ${group.join()}`)),
        { concurrent },
      );
      expect(await result.toArray()).toEqual([[1, 2]]);
      expect(log).toEqual(["closed", "after 1,2"]);
    },
  );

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
    const firstTwo = Yielded.compose(Yielded.take<number>(2), {
      concurrent: [2, "unordered"],
    });
    expect(await Yielded([1, 2, 3], firstTwo).toArray()).toEqual([1, 2]);
    expect(await Yielded([4, 5, 6], firstTwo).toArray()).toEqual([4, 5]);
    expect(await Yielded([7, 8, 9], firstTwo, firstTwo).toArray()).toEqual([
      7, 8,
    ]);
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

describe("a resolve in a concurrent one", () => {
  test("gives each item as it settles, not in the source's order", async () => {
    const { mapper } = slow((n) => n);
    const result = Yielded(
      [30, 10, 20],
      Yielded.compose(Yielded.resolve(Yielded.map(mapper)), {
        concurrent: [3, "unordered"],
      }),
    ).toArray();
    expect(await result).toEqual([10, 20, 30]);
  });

  test("has up to `count` items in flight at once", async () => {
    const { mapper, log } = slow();
    const result = Yielded(
      [1, 2, 3, 4, 5, 6, 7],
      Yielded.compose(Yielded.resolve(Yielded.map(mapper)), {
        concurrent: [3, "unordered"],
      }),
    ).toArray();
    expect((await result).toSorted()).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(log.most).toBe(3);
  });

  test("starts the next item as soon as one settles", async () => {
    const { mapper, log } = slow((n) => (n === 1 ? 40 : 5));
    const result = Yielded(
      [1, 2, 3, 4],
      Yielded.compose(Yielded.resolve(Yielded.map(mapper)), {
        concurrent: [2, "unordered"],
      }),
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
      Yielded.compose(Yielded.resolve(Yielded.map(mapper)), {
        concurrent: [3, "unordered"],
      }),
      Yielded.take(1),
    ).toArray();
    expect(await result).toEqual([1]);
    expect(log).toEqual({ reads: 3, closed: true });
  });

  test("`count` is for the block, however many resolves are in it", async () => {
    const { mapper, log } = slow((n) => 5 + n);
    const result = Yielded(
      [1, 2, 3, 4, 5, 6],
      Yielded.compose(
        Yielded.resolve(Yielded.map(mapper)),
        Yielded.filter((n) => n !== 3),
        Yielded.resolve(Yielded.map(mapper)),
        { concurrent: [2, "unordered"] },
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
      Yielded.compose(
        Yielded.resolve(Yielded.map(step("first"))),
        Yielded.resolve(Yielded.map(step("second"))),
        { concurrent: [2, "unordered"] },
      ),
    ).consume();
    expect(order).toEqual(["first 5", "second 5", "first 40", "second 40"]);
  });

  test("a resolve after the block is one at a time again", async () => {
    const inside = slow();
    const after = slow();
    const result = Yielded(
      [1, 2, 3, 4],
      Yielded.compose(Yielded.resolve(Yielded.map(inside.mapper)), {
        concurrent: [4, "unordered"],
      }),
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
      Yielded.compose(
        Yielded.compose(Yielded.resolve(Yielded.map(mapper)), {
          concurrent: [2, "unordered"],
        }),
        { concurrent: [3, "unordered"] },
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
      Yielded.compose(Yielded.resolve(Yielded.map(mapper)), {
        concurrent: [3, "unordered"],
      }),
    ).toArray();
    expect(await result).toEqual([10, 20, 30]);
    expect(log.most).toBe(3);
  });
});

describe("a concurrent block", () => {
  test("awaits nothing that isn't in a resolve", async () => {
    const result = Yielded(
      [1, 2],
      Yielded.compose(
        Yielded.map((n) => n * 2),
        { concurrent: [3, "unordered"] },
      ),
    ).toArray();
    expect(await result).toEqual([2, 4]);
    const promises = await Yielded(
      [1, 2],
      Yielded.compose(Yielded.map(later), { concurrent: [3, "unordered"] }),
    ).toArray();
    expect(promises).toEqual([expect.any(Promise), expect.any(Promise)]);
  });

  test("gives what its copies hold together when the source ends", async () => {
    const { mapper } = slow((n) => n);
    const result = Yielded(
      [30, 10, 20],
      Yielded.compose(
        Yielded.resolve(Yielded.map(mapper)),
        gathered<number>(),
        { concurrent: [3, "unordered"] },
      ),
    ).toArray();
    expect(await result).toEqual([[10, 20, 30]]);
  });

  test.each([
    ["filter", Yielded.filter],
    ["tap", Yielded.tap],
  ] as const)(
    "runs the callback of a resolved %s concurrently",
    async (_name, create) => {
      const { mapper, log } = slow();
      const result = Yielded(
        [1, 2, 3, 4, 5, 6],
        Yielded.compose(Yielded.resolve(create(mapper)), {
          concurrent: [3, "unordered"],
        }),
      ).toArray();
      expect((await result).toSorted()).toEqual([1, 2, 3, 4, 5, 6]);
      expect(log.most).toBe(3);
    },
  );

  test("gives the items an async filter keeps, as it answers", async () => {
    const result = Yielded(
      [40, 15, 20, 5],
      Yielded.compose(
        Yielded.resolve(Yielded.filter((n) => later(n !== 20, n))),
        { concurrent: [4, "unordered"] },
      ),
    ).toArray();
    expect(await result).toEqual([5, 15, 40]);
  });

  test("its copies share a take, which gives the first items that get to it", async () => {
    const { source, log } = tracked();
    const { mapper } = slow();
    const result = Yielded(
      source,
      Yielded.compose(Yielded.resolve(Yielded.map(mapper)), Yielded.take(2), {
        concurrent: [3, "unordered"],
      }),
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
      Yielded.compose(
        Yielded.map((text, index) => `${index}:${text}`),
        { concurrent: [3, "unordered"] },
      ),
    ).toArray();
    expect(await result).toEqual(["0:a", "1:b", "2:c"]);
  });

  test("is one operator, which pulls the ones before it", async () => {
    const { source, log } = tracked();
    const result = Yielded(
      source,
      Yielded.map((n) => n * 10),
      Yielded.compose(Yielded.resolve(Yielded.map(later)), {
        concurrent: [2, "unordered"],
      }),
      Yielded.take(3),
    ).toArray();
    expect((await result).toSorted((a, b) => a - b)).toEqual([10, 20, 30]);
    expect(log.closed).toBe(true);
  });

  test("with take(0) after it, nothing is pulled from the source", async () => {
    const { source, log } = tracked();
    const result = Yielded(
      source,
      Yielded.compose(Yielded.resolve(Yielded.map(later)), {
        concurrent: [3, "unordered"],
      }),
      Yielded.take(0),
    ).toArray();
    expect(await result).toEqual([]);
    expect(log.reads).toBe(0);
  });

  test.each([0, -1, 1.5, 51, NaN])(
    "throws a RangeError at once for a count of %s",
    (count) => {
      const create = () =>
        Yielded.compose(Yielded.take(1), { concurrent: count });
      expect(create).toThrow(RangeError);
      expect(create).toThrow("{ concurrent }");
      expect(() => Yielded([], { concurrent: count })).toThrow(RangeError);
    },
  );

  test("with a count of 1 keeps the source's order", async () => {
    const { mapper, log } = slow((n) => 10 - n);
    const result = Yielded(
      [1, 2, 3],
      Yielded.compose(Yielded.resolve(Yielded.map(mapper)), {
        concurrent: 1,
      }),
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
        Yielded.compose(wait(), operator, { concurrent: [3, "unordered"] }),
    ],
    [
      "a block in a block",
      (operator: ICreateOperator<any>) =>
        Yielded.compose(
          Yielded.compose(wait(), operator, { concurrent: [2, "unordered"] }),
          {
            concurrent: [2, "unordered"],
          },
        ),
    ],
    [
      "a block in a resolve",
      (operator: ICreateOperator<any>) =>
        Yielded.resolve(
          Yielded.compose(wait(), operator, { concurrent: [3, "unordered"] }),
        ),
    ],
  ] as [string, (operator: ICreateOperator<any>) => ICreateOperator<any>][])(
    "in %s",
    async (_name, inBlock) => {
      const run = (operator: ICreateOperator<any>) =>
        Yielded(source, inBlock(operator)).toArray();
      expect(await run(Yielded.take(2))).toHaveLength(2);
      expect(sorted(await run(Yielded.drop(2)))).toEqual([3, 4, 5, 6, 7, 8, 9]);
      expect(await run(Yielded.dropLast(2))).toHaveLength(7);
      expect(sorted(await run(Yielded.map((_item, index) => index)))).toEqual([
        0, 1, 2, 3, 4, 5, 6, 7, 8,
      ]);
      expect(
        await run(Yielded.mapPairwise((a: number, b: number) => [a, b])),
      ).toHaveLength(8);
    },
  );
});

describe("a composed operator among a pipeline's own operators", () => {
  const counts = [1, [3, "many-per-step"], [3, "one-per-step"]] as const;
  const cases = counts.flatMap((inner) =>
    counts.map((outer) => [inner, outer] as const),
  );

  test.each(cases)(
    "an error in one with %j comes after the items ahead of it in the pipeline, with %j",
    async (inner, outer) => {
      const failAtNine = (n: number) => {
        if (n === 9) throw new Error("failed at 9");
        return n;
      };
      const result = Yielded(
        [1, 2, 3, 4, 5, 6, 7, 8, 9],
        Yielded.compose(Yielded.map(failAtNine), { concurrent: inner }),
        Yielded.resolve(Yielded.map((n: number, index) => later([n, index]))),
        { concurrent: outer },
      );
      const given: unknown[] = [];
      const reading = (async () => {
        for await (const item of result) given.push(item);
      })();
      await expect(reading).rejects.toThrow("failed at 9");
      expect(given).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map((n) => [n, n - 1]));
    },
  );

  test("with one item at a time, an error before it comes after the items it still has", async () => {
    const failAtNine = (n: number) => {
      if (n === 9) throw new Error("failed at 9");
      return n;
    };
    // 8 is still in the composed operator when 9 fails before it.
    const result = Yielded(
      [1, 2, 3, 4, 5, 6, 7, 8, 9],
      Yielded.map(failAtNine),
      Yielded.compose(
        Yielded.resolve(Yielded.map((n: number) => later(n, 5))),
        { concurrent: 2 },
      ),
    );
    const given: number[] = [];
    const reading = (async () => {
      for await (const item of result) given[given.length] = item;
    })();
    await expect(reading).rejects.toThrow("failed at 9");
    expect(given).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  test("with one item at a time, nothing in it begins before it's asked for", async () => {
    const { source, log } = tracked();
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
    const { source, log } = tracked();
    const started: number[] = [];
    const result = Yielded(
      source,
      Yielded.compose(
        Yielded.resolve(
          Yielded.map(async (n: number) => {
            started.push(n);
            return later(n, 5);
          }),
        ),
        { concurrent: [3, "unordered"] },
      ),
      Yielded.take(2),
    );
    expect(await result.toArray()).toHaveLength(2);
    expect(log.closed).toBe(true);
    const startedThen = started.length;
    await later(undefined, 20);
    expect(started).toHaveLength(startedThen);
  });

  test("with one item at a time, the pipeline's own operators await one answer at a time", async () => {
    const running = { filter: 0, fetch: 0, map: 0 };
    const most = { own: 0, fetch: 0 };
    const order: string[] = [];
    const step =
      <T>(name: keyof typeof running, ms: (n: number) => number, to: T) =>
      async (n: number) => {
        order.push(`${name} ${n}`);
        running[name]++;
        most.own = Math.max(most.own, running.filter + running.map);
        most.fetch = Math.max(most.fetch, running.fetch);
        await later(undefined, ms(n));
        running[name]--;
        return to;
      };
    // The first user is there while the filter is still asked about 3.
    const result = Yielded(
      [1, 2, 3, 4],
      Yielded.resolve(
        Yielded.filter(step("filter", (n) => (n === 3 ? 60 : 2), true)),
      ),
      Yielded.compose(
        Yielded.resolve(
          Yielded.map((n: number) =>
            step("fetch", () => (n === 2 ? 30 : 10), n * 10)(n),
          ),
        ),
        { concurrent: 2 },
      ),
      Yielded.resolve(
        Yielded.map((n: number) => step("map", () => 10, n + 1)(n)),
      ),
    );
    expect(await result.toArray()).toEqual([11, 21, 31, 41]);
    expect(most).toEqual({ own: 1, fetch: 2 });
    // A user that is there is mapped before the next id is filtered.
    expect(order).toEqual([
      "filter 1",
      "fetch 1",
      "filter 2",
      "fetch 2",
      "map 10",
      "filter 3",
      "map 20",
      "fetch 3",
      "filter 4",
      "fetch 4",
      "map 30",
      "map 40",
    ]);
  });

  test("its count is for each runner of an unordered one around it, so the counts multiply", async () => {
    const { mapper, log } = slow();
    const numbers = Array.from({ length: 24 }, (_, index) => index);
    const inner = Yielded.compose(Yielded.resolve(Yielded.map(mapper)), {
      concurrent: 2,
    });
    const result = Yielded(
      numbers,
      Yielded.compose(inner, { concurrent: [3, "unordered"] }),
    );
    expect(await result.toArray()).toHaveLength(24);
    expect(log.most).toBe(6);
  });

  test("the pipeline's own operators before and after it share the pipeline's count", async () => {
    const own = { running: 0, most: 0 };
    const counted = () =>
      Yielded.resolve(
        Yielded.map(async (n: number) => {
          own.most = Math.max(own.most, ++own.running);
          await later(undefined, 5);
          own.running--;
          return n;
        }),
      );
    for (const order of ["many-per-step", "unordered"] as const) {
      own.most = 0;
      const result = Yielded(
        Array.from({ length: 30 }, (_, index) => index),
        counted(),
        Yielded.compose(Yielded.resolve(Yielded.map((n) => later(n, 3)))),
        counted(),
        { concurrent: [5, order] },
      );
      expect(await result.toArray()).toHaveLength(30);
      expect(own.most).toBe(5);
    }
  });
});

describe("a block reads and gives", () => {
  /** Notes each read, and what comes out. */
  const noted = (items: number[]) => {
    const log: string[] = [];
    const source = (function* () {
      for (const item of items) {
        log.push(`read ${item}`);
        yield item;
      }
    })();
    return { log, source, out: Yielded.tap((n) => log.push(`out ${n}`)) };
  };

  test("the next item as soon as there is room for it, and not before", async () => {
    const { log, source, out } = noted([30, 10, 50, 70, 90]);
    const result = Yielded(
      source,
      Yielded.compose(
        Yielded.resolve(Yielded.map((n) => later(n, n))),
        Yielded.filter((n) => n !== 10),
        Yielded.resolve(Yielded.map((n) => later(n))),
        { concurrent: [2, "unordered"] },
      ),
      out,
      Yielded.take(2),
    ).toArray();
    expect(await result).toEqual([30, 50]);
    expect(log).toEqual([
      "read 30",
      "read 10",
      "read 50", // once 10 is left out
      "out 30",
      "read 70",
      "out 50",
    ]);
  });

  test("gives what is ready before it reads more", async () => {
    const { log, source, out } = noted([1, 2, 3, 4, 5]);
    const gate = later(undefined, 5);
    const result = Yielded(
      source,
      Yielded.compose(
        // 1 and 2 are ready at once, and the others later.
        Yielded.resolve(
          Yielded.map((n: number) =>
            n > 2 ? later(n, n) : gate.then(() => n),
          ),
        ),
        { concurrent: [2, "unordered"] },
      ),
      out,
      Yielded.take(3),
    ).toArray();
    expect(await result).toEqual([1, 2, 3]);
    expect(log).toEqual([
      "read 1",
      "read 2",
      "out 1",
      "out 2",
      "read 3",
      "read 4",
      "out 3",
    ]);
  });
});

describe("an error in a concurrent one", () => {
  const error = new Error("rejected");

  test("comes after the items that were ready before it", async () => {
    const gate = later(undefined, 5);
    const pipeline = Yielded(
      [1, 2],
      Yielded.compose(
        Yielded.resolve(
          Yielded.map(async (n: number) => {
            await gate;
            if (n === 2) throw error;
            return n;
          }),
        ),
        { concurrent: [2, "unordered"] },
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
      Yielded.compose(
        Yielded.resolve(
          Yielded.map((n) => {
            started.push(n);
            return n === 2 ? Promise.reject(error) : later(n, 20);
          }),
        ),
        { concurrent: [2, "unordered"] },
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
      Yielded.compose(
        Yielded.compose(
          gathered<number>(),
          Yielded.tap((group) => groups.push(group)),
          { concurrent: [2, "unordered"] },
        ),
        { concurrent: [2, "unordered"] },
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
        Yielded.compose(
          Yielded.resolve(
            Yielded.map((n) => later(n, n).then(() => Promise.reject(error))),
          ),
          { concurrent: [3, "unordered"] },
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
      Yielded.compose(
        Yielded.resolve(Yielded.map((n) => later(n))),
        Yielded.map((n) => {
          if (n === 2) throw error;
          return n;
        }),
        { concurrent: [2, "unordered"] },
      ),
    ).toArray();
    await expect(result).rejects.toBe(error);
    expect(log.closed).toBe(true);
  });
});
