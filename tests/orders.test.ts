import { describe, expect, test } from "vitest";
import {
  Yielded,
  type ICreateOperator,
  type IYieldedConcurrent,
  type IYieldedOrder,
} from "../src/index.ts";
import { gathered, later, tracked, trackedAsync } from "./utils.ts";

// The `order` option: which items may overtake which. `compose.test.ts` has
// the default, "unordered".

/** Those where the items come out in the source's order. */
const inOrder: IYieldedOrder[] = ["many-per-step", "one-per-step"];

/** Those where no item overtakes another anywhere. */
const noOvertaking: IYieldedOrder[] = ["many-per-step", "one-per-step"];

const wait = (n: number) => later(n, n);
const waiting = () => Yielded.resolve(Yielded.map(wait));

/** A mapper that takes `ms(n)` and notes when each item starts and ends. */
function noted(name: string, log: string[], ms: (n: number) => number) {
  return Yielded.resolve(
    Yielded.map(async (n: number) => {
      log.push(`${name} ${n} starts`);
      await later(undefined, ms(n));
      log.push(`${name} ${n} ends`);
      return n;
    }),
  );
}

describe.each(inOrder)("order: %j", (order) => {
  const options = { concurrent: [3, order] } as const;

  test("gives the items in the source's order, however long each takes", async () => {
    const source = [30, 5, 20, 1, 10];
    const block = Yielded.compose(waiting(), options);
    expect(await Yielded(source, block).toArray()).toEqual(source);
    expect(await Yielded(source, waiting(), options).toArray()).toEqual(source);
  });

  test("leaves items out, and gives several for one, in order", async () => {
    const result = Yielded(
      [30, 5, 20, 1, 10],
      waiting(),
      Yielded.resolve(Yielded.filter((n) => later(n !== 20, 30 - n))),
      Yielded.flatMap((n) => [n, -n]),
      options,
    ).toArray();
    expect(await result).toEqual([30, -30, 5, -5, 1, -1, 10, -10]);
  });

  test("an error comes after the items before it, and stops the ones after it", async () => {
    const { source, log } = trackedAsync([1, 2, 3, 4, 5, 6, 7, 8]);
    const error = new Error("3");
    const pipeline = Yielded(
      source,
      Yielded.resolve(
        Yielded.map(async (n) => {
          if (n === 3) throw error;
          return later(n, 20);
        }),
      ),
      options,
    );
    const items: number[] = [];
    const reading = (async () => {
      for await (const item of pipeline) items.push(item);
    })();
    await expect(reading).rejects.toBe(error);
    expect(items).toEqual([1, 2]);
    expect(log.closed).toBe(true);
    expect(log.reads).toBeLessThan(8);
  });

  test("an error nobody gets to is no error", async () => {
    const pipeline = Yielded(
      [1, 2, 3],
      Yielded.resolve(
        Yielded.map((n) => (n === 2 ? Promise.reject(n) : later(n, 10))),
      ),
      options,
    );
    expect(await pipeline.first()).toBe(1);
  });

  test.each([4, 5, 6, 7, 8])(
    "an operator that has returned needs no later item, nor its error (which is item %i)",
    async (failing) => {
      const { source, log } = tracked();
      const result = Yielded(
        source,
        Yielded.map((n) => {
          if (n === failing) throw new Error("never needed");
          return n;
        }),
        Yielded.resolve(Yielded.map((n) => later(n, 5))),
        Yielded.take(2),
        { concurrent: [4, order] },
      ).toArray();
      // With one item at a time, nothing after 2 is read.
      expect(await result).toEqual([1, 2]);
      expect(log.closed).toBe(true);
    },
  );

  test("closes the source once what is after it has enough", async () => {
    const { source, log } = tracked();
    const result = Yielded(
      source,
      Yielded.compose(
        Yielded.resolve(Yielded.map((n) => later(n, 5))),
        options,
      ),
      Yielded.take(2),
    );
    expect(await result.toArray()).toEqual([1, 2]);
    expect(log.closed).toBe(true);
    expect(log.reads).toBeLessThanOrEqual(5);
  });

  test("calls no callback after an abort", async () => {
    const controller = new AbortController();
    const log: string[] = [];
    const result = Yielded(
      [1, 2, 3, 4],
      noted("a", log, () => 20),
      noted("b", log, () => 20),
      { ...options, signal: controller.signal },
    ).toArray();
    setTimeout(() => controller.abort("enough"), 5);
    await expect(result).rejects.toBe("enough");
    await later(undefined, 40);
    expect(log.filter((line) => line.startsWith("b"))).toEqual([]);
  });

  test("gives what is held when the source ends, and nothing for no items", async () => {
    const all = () =>
      Yielded.compose(
        Yielded.map((n: number) => n),
        gathered<number>(),
        options,
      );
    expect(await Yielded([1, 2, 3], all()).toArray()).toEqual([[1, 2, 3]]);
    expect(await Yielded([], all()).toArray()).toEqual([]);
  });

  test("works in itself, in a resolve, and from the beginning each time", async () => {
    const source = [12, 3, 8, 1];
    const inner = Yielded.compose(waiting(), { concurrent: [2, order] });
    const outer = Yielded.compose(inner, waiting(), options);
    expect(await Yielded(source, outer).toArray()).toEqual(source);
    expect(await Yielded(source, outer).toArray()).toEqual(source);
    const resolved = Yielded.resolve(
      Yielded.compose(Yielded.map(wait), options),
    );
    expect(await Yielded(source, resolved).toArray()).toEqual(source);
  });

  test("a slow source doesn't hold an item back that is ready", async () => {
    const log: string[] = [];
    const source = (async function* () {
      for (const n of [1, 2, 3]) {
        await later(undefined, 30);
        log.push(`read ${n}`);
        yield n;
      }
    })();
    await Yielded(
      source,
      Yielded.resolve(Yielded.map((n) => later(n, 2))),
      options,
    ).forEach((n) => log.push(`out ${n}`));
    expect(log).toEqual([1, 2, 3].flatMap((n) => [`read ${n}`, `out ${n}`]));
  });
});

describe.each(noOvertaking)("order: %j, where nothing overtakes", (order) => {
  const source = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  // Later items are often quicker than earlier ones.
  const uneven = (): ICreateOperator<any> =>
    Yielded.resolve(Yielded.map((n) => later(n, (Number(n) * 7) % 10)));

  test.each([
    ["take", () => Yielded.take(4)],
    ["drop", () => Yielded.drop(4)],
    ["dropLast", () => Yielded.dropLast(4)],
    ["an index", () => Yielded.map((n: number, index) => n * 10 + index)],
    ["mapPairwise", () => Yielded.mapPairwise((a: number, b: number) => a - b)],
    ["flatMap", () => Yielded.flatMap((n: number) => [n, n, n])],
    [
      "an awaited filter after a filter",
      () =>
        Yielded.compose(
          Yielded.filter((n: number) => n !== 2),
          Yielded.resolve(Yielded.filter((n) => later(n % 3 !== 0, 9 - n))),
        ),
    ],
  ] as [string, () => ICreateOperator<any>][])(
    "%s gives what it gives with one item at a time",
    async (_name, create) => {
      const operators = () => [uneven(), create(), uneven()] as const;
      const result = await Yielded(source, ...operators()).toArray();
      expect(
        await Yielded(source, ...operators(), {
          concurrent: [4, order],
        }).toArray(),
      ).toEqual(result);
    },
  );

  test("the callbacks of each operator are called in order", async () => {
    const log: string[] = [];
    await Yielded(
      [1, 2, 3, 4],
      noted("a", log, (n) => 12 - n * 3),
      noted("b", log, (n) => 12 - n * 3),
      { concurrent: [4, order] },
    ).consume();
    for (const name of ["a", "b"]) {
      expect(
        log.filter((line) => line.startsWith(name) && line.endsWith("starts")),
      ).toEqual([1, 2, 3, 4].map((n) => `${name} ${n} starts`));
    }
  });
});

describe.each(noOvertaking)("order: %j, when an operator returns", (order) => {
  test.each([1, 2, 3, 4, 5])(
    "take(%i) gives that many, with more items at once than it takes",
    async (size) => {
      const { source, log } = tracked();
      const result = Yielded(
        source,
        Yielded.resolve(Yielded.map((n) => later(n, 9 - n))),
        Yielded.take(size),
        { concurrent: [5, order] },
      );
      expect(await result.toArray()).toEqual([1, 2, 3, 4, 5].slice(0, size));
      expect(log.closed).toBe(true);
    },
  );

  test("its copies that wait for an item get none", async () => {
    const taken: number[] = [];
    const once: ICreateOperator<number> = () => {
      let isDone = false;
      return function* () {
        while (!isDone) {
          const data = yield { type: "READ" };
          taken.push(data);
          if (data !== 2) continue;
          isDone = true;
          yield { type: "WRITE", data };
        }
      };
    };
    const { source, log } = tracked();
    const result = Yielded(
      source,
      Yielded.resolve(Yielded.map((n) => later(n, 5))),
      once,
      { concurrent: [3, order] },
    );
    expect(await result.toArray()).toEqual([2]);
    expect(log.closed).toBe(true);
    // No item after the one it returned at is given to a copy that waited.
    expect(taken.filter((n) => n > 3)).toEqual([]);
  });
});

describe('order: "many-per-step"', () => {
  const options = { concurrent: [3, "many-per-step"] } as const;

  test("has several items in one operator, and none goes on before an earlier one", async () => {
    const log: string[] = [];
    const result = Yielded(
      [1, 2, 3],
      noted("a", log, (n) => [30, 5, 15][n - 1]!),
      noted("b", log, () => 5),
      options,
    ).toArray();
    expect(await result).toEqual([1, 2, 3]);
    expect(log.slice(0, 6)).toEqual([
      "a 1 starts",
      "a 2 starts",
      "a 3 starts",
      "a 2 ends",
      "a 3 ends",
      "a 1 ends",
    ]);
    expect(log.slice(6, 9)).toEqual(["b 1 starts", "b 2 starts", "b 3 starts"]);
  });

  test("an answer that is there at once waits for an earlier one that isn't", async () => {
    const log: number[] = [];
    const cached = (n: number) => (n === 1 ? later(n, 20) : n);
    const result = Yielded(
      [1, 2, 3],
      Yielded.resolve(Yielded.map(cached)),
      Yielded.resolve(Yielded.filter((n) => cached(n))),
      Yielded.tap((n) => log.push(n)),
      options,
    ).toArray();
    expect(await result).toEqual([1, 2, 3]);
    expect(log).toEqual([1, 2, 3]);
  });

  test("has no more than `concurrent` at work, also when one gives many", async () => {
    for (const concurrent of [2, 3, 4]) {
      const running = { now: 0, most: 0 };
      const result = Yielded(
        [1, 2, 3],
        waiting(),
        Yielded.flatMap((n) => [n, n, n, n]),
        Yielded.resolve(
          Yielded.map(async (n) => {
            running.most = Math.max(running.most, ++running.now);
            await later(undefined, 4);
            running.now--;
            return n;
          }),
        ),
        { concurrent: [concurrent, "many-per-step"] },
      ).toArray();
      expect(await result).toEqual([1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3]);
      expect(running.most).toBe(concurrent);
    }
  });

  test("an operator gets another copy only when those it has are busy", async () => {
    let copies = 0;
    const counted: ICreateOperator<number> = () =>
      function* () {
        copies++;
        while (true) yield { type: "WRITE", data: yield { type: "READ" } };
      };
    const source = [1, 2, 3, 4, 5, 6, 7, 8];
    await Yielded(source, counted, waiting(), {
      concurrent: [8, "many-per-step"],
    }).consume();
    expect(copies).toBe(1);
  });
});

describe('order: "one-per-step"', () => {
  const step = (name: string, log: string[]) => noted(name, log, () => 10);

  test("has one item in each operator, as on an assembly line", async () => {
    const log: string[] = [];
    await Yielded([1, 2, 3], step("a", log), step("b", log), step("c", log), {
      concurrent: [3, "one-per-step"],
    }).consume();
    const starts = log.filter((line) => line.endsWith("starts"));
    expect(starts).toEqual([
      "a 1 starts",
      "b 1 starts",
      "a 2 starts",
      "c 1 starts",
      "b 2 starts",
      "a 3 starts",
      "c 2 starts",
      "b 3 starts",
      "c 3 starts",
    ]);
    for (const name of ["a", "b", "c"]) {
      const own = log.filter((line) => line.startsWith(name));
      expect(own).toEqual(
        [1, 2, 3].flatMap((n) => [`${name} ${n} starts`, `${name} ${n} ends`]),
      );
    }
  });

  test("works on as many as it has operators, or fewer if the count is", async () => {
    const run = async (count: number) => {
      const running = { now: 0, most: 0 };
      const work = () =>
        Yielded.resolve(
          Yielded.map(async (n: number) => {
            running.most = Math.max(running.most, ++running.now);
            await later(undefined, 5);
            running.now--;
            return n;
          }),
        );
      await Yielded([1, 2, 3, 4, 5, 6], work(), work(), work(), work(), {
        concurrent: [count, "one-per-step"],
      }).consume();
      return running.most;
    };
    expect(await run(50)).toBe(4);
    expect(await run(4)).toBe(4);
    expect(await run(2)).toBe(2);
    expect(await run(1)).toBe(1);
  });

  test("an operator holds its item until the next one is free", async () => {
    const { source, log } = tracked();
    const pipeline = Yielded(
      source,
      Yielded.map((n) => n),
      Yielded.resolve(Yielded.map((n) => later(n, 30))),
      { concurrent: [2, "one-per-step"] },
    );
    const first = pipeline.next();
    await later(undefined, 10);
    // 1 is in the second operator, and 2 waits for it in the first.
    expect(log.reads).toBe(2);
    expect(await first).toEqual({ done: false, value: 1 });
    await pipeline.return();
    expect(log.closed).toBe(true);
  });
});

describe.each(inOrder)("a block with order: %j in another", (order) => {
  test.each(["many-per-step", "one-per-step"] as const)(
    "keeps its items and their order in one with order: %j",
    async (inner) => {
      const source = Array.from({ length: 15 }, (_, n) => n);
      const uneven = (by: number) =>
        Yielded.resolve(Yielded.map((n: number) => later(n, (n * by) % 9)));
      const block = () =>
        Yielded.compose(uneven(5), uneven(2), { concurrent: [3, inner] });
      for (const concurrent of [2, 5]) {
        const result = Yielded(source, uneven(7), block(), block(), {
          concurrent: [concurrent, order],
        });
        expect(await result.toArray()).toEqual(source);
      }
      const alone = Yielded(source, Yielded.resolve(block()), {
        concurrent: 1,
      });
      expect(await alone.toArray()).toEqual(source);
    },
  );
});

describe('order: "unordered"', () => {
  test.each(["unordered", "many-per-step", "one-per-step"] as const)(
    "loses no item with a block in it that has order: %j",
    async (order) => {
      const items = Array.from({ length: 20 }, (_, n) => n);
      // Slow, so that an item comes while the block is busy with others.
      const slowly = async function* () {
        for (const item of items) {
          await later(undefined, 2);
          yield item;
        }
      };
      const uneven = (by: number) =>
        Yielded.resolve(Yielded.map((n: number) => later(n, (n * by) % 9)));
      const inner = () =>
        Yielded.resolve(
          Yielded.compose(
            uneven(5),
            Yielded.map((n) => later(n, (n * 2) % 7)),
            { concurrent: [4, order] },
          ),
        );
      for (const concurrent of [2, 4]) {
        const result = await Yielded(slowly(), inner(), uneven(7), inner(), {
          concurrent: [concurrent, "unordered"],
        }).toArray();
        expect(result.toSorted((a, b) => a - b)).toEqual(items);
      }
    },
  );
});

describe.each(["unordered", "many-per-step", "one-per-step"] as const)(
  "a resolve around a block with order: %j",
  (order) => {
    test("awaits what it gives while the items in it go on", async () => {
      const source = Array.from({ length: 12 }, (_, n) => n);
      const block = Yielded.compose(
        Yielded.resolve(Yielded.map((n: number) => later(n, (n * 5) % 7))),
        // What the block gives is awaited outside it.
        Yielded.map((n) => later(n, (n * 3) % 8)),
        { concurrent: [4, order] },
      );
      const alone = await Yielded(source, Yielded.resolve(block)).toArray();
      expect(alone.toSorted((a, b) => a - b)).toEqual(source);
      const inBlock = await Yielded(source, Yielded.resolve(block), {
        concurrent: [2, order],
      }).toArray();
      expect(inBlock.toSorted((a, b) => a - b)).toEqual(source);
    });
  },
);

describe("batch and takeWhile need their items one at a time, in order", () => {
  const source = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  const pairs = [[1, 2], [3, 4], [5, 6], [7, 8], [9]];
  // Later items are often quicker than earlier ones.
  const uneven = () =>
    Yielded.resolve(Yielded.map((n: number) => later(n, (n * 7) % 10)));
  const inPairs = () => Yielded.batch((group: number[]) => group.length < 2);
  const awaited = () =>
    Yielded.resolve(
      Yielded.batch((group: number[]) => later(group.length < 2, 3)),
    );
  const upToFive = () => Yielded.takeWhile((n: number) => n !== 5);

  describe.each([
    ["batch", inPairs],
    ["an awaited batch", awaited],
    ["takeWhile", upToFive],
  ] as [string, () => ICreateOperator<any>][])("%s", (_name, create) => {
    test.each([
      2,
      [2, "many-per-step"],
      [2, "unordered"],
    ] as IYieldedConcurrent[])("throws at once with %j", (concurrent) => {
      let closed = 0;
      // Not a generator: one that hasn't started has nothing to close.
      const source: Iterator<number> = {
        next: () => ({ done: true, value: undefined }),
        return: () => ({ done: true, value: closed++ }),
      };
      const start = () => Yielded(source, create(), { concurrent });
      expect(start).toThrow(TypeError);
      expect(start).toThrow("needs its items one at a time, in order");
      expect(closed).toBe(2);
      expect(() => Yielded.compose(create(), { concurrent })).not.toThrow();
      expect(() =>
        Yielded([], Yielded.compose(create(), { concurrent })),
      ).toThrow(TypeError);
    });

    test.each([
      undefined,
      1,
      [1, "one-per-step"],
      [3, "one-per-step"],
    ] as IYieldedConcurrent[])("runs with %j", async (concurrent) => {
      const operators = () => [uneven(), create(), uneven()] as const;
      const expected = await Yielded(source, ...operators()).toArray();
      const result = Yielded(source, ...operators(), { concurrent });
      expect(await result.toArray()).toEqual(expected);
    });

    test("runs in a `compose` of its own, where the items around it are many per step", async () => {
      const operators = () =>
        [uneven(), Yielded.compose(create()), uneven()] as const;
      const expected = await Yielded(source, ...operators()).toArray();
      const result = Yielded(source, ...operators(), {
        concurrent: [3, "many-per-step"],
      });
      expect(await result.toArray()).toEqual(expected);
    });

    test("throws next to others in a `compose` that isn't one per step, whatever is around that", () => {
      const inside = Yielded.compose(create(), {
        concurrent: [3, "unordered"],
      });
      expect(() =>
        Yielded([], inside, { concurrent: [2, "one-per-step"] }),
      ).toThrow('it runs in the order "unordered"');
    });
  });

  test("takeWhile in a `compose` of its own gets one item at a time in an unordered pipeline, as they get to it", async () => {
    const asked: [number, number][] = [];
    const { source, log } = tracked([30, 10, 50, 20, 40]);
    const result = Yielded(
      source,
      waiting(),
      Yielded.compose(
        Yielded.takeWhile((n: number, index) => {
          asked.push([n, index]);
          return n !== 30;
        }),
        { concurrent: 1 },
      ),
      { concurrent: [5, "unordered"] },
    );
    expect(await result.toArray()).toEqual([10, 20]);
    // One generator: each item once, in the order they were ready.
    expect(asked).toEqual([
      [10, 0],
      [20, 1],
      [30, 2],
    ]);
    expect(log.closed).toBe(true);
  });

  test("batch in a `compose` of its own groups what an unordered pipeline gives, as it comes", async () => {
    const result = Yielded(
      [30, 10, 50, 20, 40],
      waiting(),
      Yielded.compose(inPairs()),
      Yielded.resolve(Yielded.map((group) => later(group, 5))),
      { concurrent: [5, "unordered"] },
    );
    expect(await result.toArray()).toEqual([[10, 20], [30, 40], [50]]);
  });

  test("batch has its groups while one of them waits to be read", async () => {
    const result = Yielded(source, uneven(), inPairs(), {
      concurrent: [3, "one-per-step"],
    });
    expect(await result.toArray()).toEqual(pairs);
  });

  test("batch has them with an awaited predicate", async () => {
    const result = Yielded(source, uneven(), awaited(), {
      concurrent: [4, "one-per-step"],
    });
    expect(await result.toArray()).toEqual(pairs);
  });

  test("batch has them when the operator after it takes its groups", async () => {
    const result = Yielded(
      source,
      inPairs(),
      Yielded.resolve(Yielded.map((group) => later(group, 10))),
      { concurrent: [4, "one-per-step"] },
    );
    expect(await result.toArray()).toEqual(pairs);
  });

  test("an awaited takeWhile stops at the first item to fail, and closes the source", async () => {
    const { source, log } = tracked();
    const result = Yielded(
      source,
      Yielded.resolve(Yielded.map((n) => later(n, 5))),
      Yielded.resolve(Yielded.takeWhile((n) => later(n < 3, 5))),
      { concurrent: [4, "one-per-step"] },
    );
    expect(await result.toArray()).toEqual([1, 2]);
    expect(log.closed).toBe(true);
  });
});

describe("the option", () => {
  const first = Yielded.take<number>(1);

  test("is checked at once", () => {
    const order = "sideways" as IYieldedOrder;
    const create = () => Yielded.compose(first, { concurrent: [2, order] });
    expect(create).toThrow(RangeError);
    expect(create).toThrow(
      'order must be one of "many-per-step", "one-per-step", "unordered"',
    );
    expect(() => Yielded([], { concurrent: [2, order] })).toThrow(
      'but got "sideways"',
    );
    expect(() =>
      Yielded.compose(first, { concurrent: [0, "many-per-step"] }),
    ).toThrow("the count must be an integer from 1 to 50, but got 0");
    const noCount = [] as unknown as [number, IYieldedOrder];
    expect(() => Yielded.compose(first, { concurrent: noCount })).toThrow(
      RangeError,
    );
  });

  test.each(["many-per-step", "unordered"] as const)(
    "a count of 1 with the order %j is refused, because it would be one per step",
    (order) => {
      const start = () => Yielded([], { concurrent: [1, order] });
      expect(start).toThrow(RangeError);
      expect(start).toThrow(
        `{ concurrent: [1, "${order}"] }: with a count of 1 the order can only be "one-per-step"`,
      );
      expect(() => Yielded.compose(first, { concurrent: [1, order] })).toThrow(
        RangeError,
      );
      expect(() => Yielded([], { concurrent: 1 })).not.toThrow();
      expect(() =>
        Yielded([], { concurrent: [1, "one-per-step"] }),
      ).not.toThrow();
    },
  );

  test('a count alone has the order "many-per-step"', async () => {
    const log: string[] = [];
    const run = (concurrent: 2 | readonly [2, "many-per-step"]) =>
      Yielded(
        [20, 1, 10],
        noted("a", log, (n) => n),
        { concurrent },
      ).toArray();
    expect(await run(2)).toEqual([20, 1, 10]);
    const alone = log.splice(0);
    expect(await run([2, "many-per-step"])).toEqual([20, 1, 10]);
    expect(log).toEqual(alone);
    // Two at once, and 10 only once 20 has gone on.
    expect(alone.slice(0, 3)).toEqual([
      "a 20 starts",
      "a 1 starts",
      "a 1 ends",
    ]);
  });
});
