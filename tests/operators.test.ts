import { describe, expect, test } from "vitest";
import { Yielded, type IYieldedOperator } from "../src/index.ts";
import { inAnyOrder, later, sources, tracked } from "./utils.ts";

// What each operator gives, over a sync and an async source, and what it
// gives when its callback returns a Promise.

const numbers = [1, 2, 3, 4, 5, 6];

describe.each(sources)(
  "operators over a $kind source, with the $runner runner",
  ({ pipe, ordered }) => {
    test("map gives what its mapper returns, and passes the index", async () => {
      const result = pipe(
        ["a", "b", "c"],
        Yielded.map((text: string, index: number) => `${index}:${text}`),
      );
      expect(await result.toArray()).toEqual(["0:a", "1:b", "2:c"]);
    });

    test("filter gives the items its predicate is truthy for", async () => {
      const result = pipe(
        numbers,
        Yielded.filter((n: number, index: number) => n % 2 === 0 && index > 1),
      );
      expect(await result.toArray()).toEqual([4, 6]);
    });

    test("tap calls its callback with each item and gives the items on", async () => {
      const seen: [number, number][] = [];
      const result = pipe(
        [5, 6],
        Yielded.tap((n: number, index: number) => seen.push([n, index])),
      );
      expect(await result.toArray()).toEqual([5, 6]);
      expect(seen).toEqual([
        [5, 0],
        [6, 1],
      ]);
    });

    test.each([
      [2, [1, 2]],
      [0, []],
      [2.9, [1, 2]],
      [9, numbers],
      [Infinity, numbers],
    ])("take(%s)", async (count, expected) => {
      expect(await pipe(numbers, Yielded.take(count)).toArray()).toEqual(
        expected,
      );
    });

    test("takeWhile gives items until its predicate is falsy for one", async () => {
      const result = pipe(
        [1, 2, 9, 1],
        Yielded.takeWhile((n: number, index: number) => n < 5 && index < 3),
      );
      expect(await result.toArray()).toEqual([1, 2]);
    });

    test.each([
      [2, [3, 4, 5, 6]],
      [0, numbers],
      [9, []],
    ])("drop(%s)", async (count, expected) => {
      expect(await pipe(numbers, Yielded.drop(count)).toArray()).toEqual(
        expected,
      );
    });

    test.each([
      [2, [1, 2, 3, 4]],
      [0, numbers],
      [9, []],
    ])("dropLast(%s)", async (count, expected) => {
      expect(await pipe(numbers, Yielded.dropLast(count)).toArray()).toEqual(
        expected,
      );
    });

    test.each([
      [undefined, [1, 2, 3, [4, [5]], 6]],
      [2, [1, 2, 3, 4, [5], 6]],
      [Infinity, [1, 2, 3, 4, 5, 6]],
      [0, [[1, 2], [3, [4, [5]]], 6]],
    ])(
      "flat(%s) flattens the items that are arrays",
      async (depth, expected) => {
        const nested = [[1, 2], [3, [4, [5]]], 6];
        const result = await pipe(nested, Yielded.flat(depth)).toArray();
        expect(inAnyOrder(result)).toEqual(inAnyOrder(expected));
        if (ordered) expect(result).toEqual(expected); // "unordered" may mix the items of two arrays
      },
    );

    test("flat gives an iterable that isn't an array as it is", async () => {
      const set = new Set([1]);
      expect(await pipe([set, "ab"], Yielded.flat()).toArray()).toEqual([
        set,
        "ab",
      ]);
    });

    test("flatMap gives each item of what its mapper returns", async () => {
      const result = pipe(
        [1, 2, 3],
        Yielded.flatMap((n: number, index: number) =>
          Array.from({ length: index }, () => n),
        ),
      );
      expect(await result.toArray()).toEqual([2, 3, 3]);
    });

    test("flatMap reads an iterator and a generator its mapper returns", async () => {
      const result = pipe(
        [1, 2],
        Yielded.flatMap((n: number) =>
          n === 1
            ? [n, n][Symbol.iterator]()
            : (function* () {
                yield n;
              })(),
        ),
      );
      const items = await result.toArray();
      expect(inAnyOrder(items)).toEqual(inAnyOrder([1, 1, 2]));
      if (ordered) expect(items).toEqual([1, 1, 2]); // "unordered" may mix the items of the two
    });

    test("flatMap reads an async generator its mapper returns, and a Promise of one", async () => {
      const twice = async function* (n: number) {
        yield n;
        await later(undefined, 1);
        yield n * 10;
      };
      const direct = Yielded([1, 2], Yielded.flatMap(twice));
      expect(await direct.toArray()).toEqual([1, 10, 2, 20]);
      const promised = Yielded(
        [1, 2],
        Yielded.flatMap(async (n: number) => twice(n)),
      );
      expect(await promised.toArray()).toEqual([1, 10, 2, 20]);
    });

    test("flatMap reads an async iterable and an async iterator that aren't generators", async () => {
      // Gives `n` and `2 * n`.
      const iterator = (n: number): AsyncIterator<number> => {
        let given = 0;
        return {
          next: async () =>
            given++ < 2
              ? { done: false, value: n * given }
              : { done: true, value: undefined },
        };
      };
      const bare = Yielded([1, 2], Yielded.flatMap(iterator));
      expect(await bare.toArray()).toEqual([1, 2, 2, 4]);
      const iterable = Yielded(
        [1, 2],
        Yielded.flatMap((n: number) => ({
          [Symbol.asyncIterator]: () => iterator(n),
        })),
      );
      expect(await iterable.toArray()).toEqual([1, 2, 2, 4]);
    });

    test("flatMap awaits every Promise on the way, so the next operator reads none", async () => {
      // An async iterator made by hand can give a Promise as an item, which an
      // async generator can't.
      const promises = (n: number): AsyncIterator<Promise<number>> => {
        let given = 0;
        return {
          next: async () =>
            given++ < 2
              ? { done: false, value: later(n * given) }
              : { done: true, value: undefined },
        };
      };
      const seen: unknown[] = [];
      const result = Yielded(
        [1, 2],
        Yielded.flatMap(async (n: number) => promises(n)),
        Yielded.flatMap((n) => [later(later(n)), n * 100]),
        Yielded.tap((n) => seen.push(n)),
      );
      const expected = [1, 100, 2, 200, 2, 200, 4, 400];
      expect(await result.toArray()).toEqual(expected);
      expect(seen).toEqual(expected);
    });

    test("mapPairwise gives its mapper each item and the one before it", async () => {
      const result = pipe(
        [1, 2, 4, 8],
        Yielded.mapPairwise(
          (previous: number, next: number) => next - previous,
        ),
      );
      expect(await result.toArray()).toEqual([1, 2, 4]);
    });

    test("mapPairwise gives nothing for fewer than two items", async () => {
      const add = (previous: number, next: number) => previous + next;
      expect(await pipe([1], Yielded.mapPairwise(add)).toArray()).toEqual([]);
      expect(await pipe([], Yielded.mapPairwise(add)).toArray()).toEqual([]);
    });

    test("batch starts a new group when its predicate is falsy", async () => {
      const result = pipe(
        numbers,
        Yielded.batch((acc: number[]) => acc.length < 4),
      );
      expect(await result.toArray()).toEqual([
        [1, 2, 3, 4],
        [5, 6],
      ]);
    });

    test("batch passes the group so far, the next item and its index", async () => {
      const calls: unknown[] = [];
      const result = pipe(
        ["a", "b", "c"],
        Yielded.batch((acc: string[], next: string, index: number) => {
          calls.push([[...acc], next, index]);
          return next !== "c";
        }),
      );
      expect(await result.toArray()).toEqual([["a", "b"], ["c"]]);
      expect(calls).toEqual([
        [["a"], "b", 1],
        [["a", "b"], "c", 2],
      ]);
    });

    test("an empty source gives nothing, and no callback is called", async () => {
      const never = () => {
        throw new Error("called");
      };
      const result = pipe(
        [],
        Yielded.map(never),
        Yielded.filter(never),
        Yielded.tap(never),
        Yielded.flatMap(never),
        Yielded.takeWhile(never),
        Yielded.mapPairwise(never),
        Yielded.batch(never),
        Yielded.flat(),
        Yielded.drop(1),
        Yielded.dropLast(1),
        Yielded.take(1),
      );
      expect(await result.toArray()).toEqual([]);
    });

    test("operators run one after another, each over what the one before gives", async () => {
      const result = pipe(
        numbers,
        Yielded.drop(1),
        Yielded.flatMap((n: number) => [n, n * 10]),
        Yielded.filter((n: number) => n % 20 !== 0),
        Yielded.batch((acc: number[]) => acc.length < 3),
        Yielded.map((group: number[]) => group.join("+")),
        Yielded.take(2),
      );
      expect(await result.toArray()).toEqual(["2+3+30", "4+5+50"]);
    });
  },
);

describe("batch", () => {
  test("rejects with the error its predicate throws, not with its last group", async () => {
    const error = new Error("predicate");
    const fail = () => {
      throw error;
    };
    const result = Yielded([1, 2], Yielded.batch(fail)).toArray();
    await expect(result).rejects.toBe(error);
  });

  test("gives no unfinished group on before that error", async () => {
    const groups: number[][] = [];
    const result = Yielded(
      [1, 2, 3],
      Yielded.batch((_group: number[], next: number) => {
        if (next === 3) throw new Error("predicate");
        return true;
      }),
      Yielded.tap((group) => groups.push(group)),
    ).toArray();
    await expect(result).rejects.toThrow("predicate");
    expect(groups).toEqual([]);
  });
});

describe("a Promise an operator's callback gives is awaited", () => {
  test("map, mapPairwise and flatMap: each item they give", async () => {
    const mapped = Yielded(
      [1, 2],
      Yielded.map((n) => later(n * 2)),
    );
    expect(await mapped.toArray()).toEqual([2, 4]);
    const pairs = Yielded(
      [1, 2, 4],
      Yielded.mapPairwise(async (a, b) => b - a),
    );
    expect(await pairs.toArray()).toEqual([1, 2]);
    const flat = Yielded(
      [1, 2],
      Yielded.flatMap((n) => [later(n), later(n * 10)]),
    );
    expect(await flat.toArray()).toEqual([1, 10, 2, 20]);
  });

  test("flatMap: a Promise of what its mapper gives", async () => {
    const flat = Yielded(
      [1, 2],
      Yielded.flatMap(async (n) => [n, n * 10]),
    );
    expect(await flat.toArray()).toEqual([1, 10, 2, 20]);
  });

  test("flat: an item of an array that is a Promise", async () => {
    const flat = Yielded([[later(1), 2], [later(3)]], Yielded.flat());
    expect(await flat.toArray()).toEqual([1, 2, 3]);
  });

  test("filter: its predicate's answer", async () => {
    const even = Yielded(
      [1, 2, 3, 4],
      Yielded.filter((n) => later(n % 2 === 0)),
    );
    expect(await even.toArray()).toEqual([2, 4]);
  });

  test("takeWhile and batch await their predicate", async () => {
    const small = Yielded(
      [1, 2, 3],
      Yielded.takeWhile((n) => later(n < 2)),
    );
    expect(await small.toArray()).toEqual([1]);
    const groups = Yielded(
      [1, 2, 3],
      Yielded.batch((group) => later(group.length < 2)),
    );
    expect(await groups.toArray()).toEqual([[1, 2], [3]]);
  });

  test("takeWhile and batch ask about one item at a time, whatever the concurrent", async () => {
    for (const order of ["one-per-step", "unordered"] as const) {
      // How many of a predicate's calls run at once.
      const counted = () => {
        const calls = { now: 0, most: 0 };
        const asked = async (answer: boolean) => {
          calls.most = Math.max(calls.most, ++calls.now);
          await later(undefined, 3);
          calls.now--;
          return answer;
        };
        return { calls, asked };
      };
      const grouping = counted();
      const taking = counted();
      const result = Yielded(
        [1, 2, 3, 4, 5, 6, 7, 8],
        Yielded.map((n) => later(n, 8 - n)),
        Yielded.batch((group) => grouping.asked(group.length < 2)),
        Yielded.takeWhile((group) => taking.asked(group.length === 2)),
        { concurrent: [3, order] },
      );
      expect(await result.toArray()).toHaveLength(4);
      expect(grouping.calls.most).toBe(1);
      expect(taking.calls.most).toBe(1);
    }
  });

  test("tap: its callback, before the item is given on", async () => {
    const order: string[] = [];
    const result = Yielded(
      [1, 2],
      Yielded.tap(async (n) => {
        await later(undefined, 5);
        order.push(`tapped ${n}`);
      }),
      Yielded.tap((n) => order.push(`given ${n}`)),
    );
    expect(await result.toArray()).toEqual([1, 2]);
    expect(order).toEqual(["tapped 1", "given 1", "tapped 2", "given 2"]);
  });

  test("a thenable that isn't a Promise too", async () => {
    const thenable = (n: number) => {
      const promise = later(n * 2);
      // oxlint-disable-next-line unicorn/no-thenable
      return { then: promise.then.bind(promise) } as PromiseLike<number>;
    };
    const result = Yielded([1, 2], Yielded.map(thenable));
    expect(await result.toArray()).toEqual([2, 4]);
  });
});

describe("an operator's arguments", () => {
  test.each([
    ["take", () => Yielded.take(-1)],
    ["take", () => Yielded.take(NaN)],
    ["drop", () => Yielded.drop(-1)],
    ["dropLast", () => Yielded.dropLast(-1)],
  ])(
    "%s throws a RangeError at once for a count it can't use",
    (name, create) => {
      expect(create).toThrow(RangeError);
      expect(create).toThrow(`${name}(count)`);
    },
  );

  test.each([
    ["map", Yielded.map],
    ["filter", Yielded.filter],
    ["tap", Yielded.tap],
    ["takeWhile", Yielded.takeWhile],
    ["flatMap", Yielded.flatMap],
    ["mapPairwise", Yielded.mapPairwise],
    ["batch", Yielded.batch],
    ["compose", (operator: any) => Yielded.compose(operator, Yielded.take(1))],
  ] as [string, (callback: any) => any][])(
    "%s throws a TypeError at once for a callback that isn't a function",
    (name, create) => {
      expect(() => create("no")).toThrow(TypeError);
      expect(() => create("no")).toThrow(`${name}(`);
    },
  );

  const refuse = () => {
    throw new RangeError("refused");
  };
  const refusing = () => ({
    run: async function* (): IYieldedOperator<number> {
      refuse();
      yield { type: "READ" };
    },
  });
  // An async generator can't throw when `Yielded(…)` is called: what it
  // throws before its first `yield` comes with the first read.
  test.each([
    ["on its own", () => refusing],
    ["in a block", () => Yielded.compose(refusing)],
  ])(
    "an operator that throws at the start %s rejects the first read, and the source is closed",
    async (_where, create) => {
      const { source, log } = tracked([1, 2]);
      source.next();
      const pipeline = Yielded(source, create(), { concurrent: 2 });
      await expect(pipeline.toArray()).rejects.toThrow(RangeError);
      expect(log.closed).toBe(true);
    },
  );

  test("one that throws at the start after a block leaves nothing running", async () => {
    const errors: unknown[] = [];
    const onError = (error: unknown) => errors.push(error);
    process.on("uncaughtException", onError);
    process.on("unhandledRejection", onError);
    try {
      const block = Yielded.compose(Yielded.map((n: number) => n));
      await expect(
        Yielded([1], block, refusing, { concurrent: 2 }).toArray(),
      ).rejects.toThrow(RangeError);
      await later(undefined, 5);
      expect(errors).toEqual([]);
    } finally {
      process.off("uncaughtException", onError);
      process.off("unhandledRejection", onError);
    }
  });

  test("flatMap rejects with a TypeError for a mapper that returns a string or a plain value", async () => {
    const text = Yielded(
      [1],
      Yielded.flatMap(() => "ab" as unknown as string[]),
    );
    await expect(text.toArray()).rejects.toThrow(TypeError);
    const plain = Yielded(
      [1],
      Yielded.flatMap((n) => n as unknown as number[]),
    );
    await expect(plain.toArray()).rejects.toThrow("flatMap(mapper)");
  });
});

describe("written out: flatMap and an inner iterator whose closing fails", () => {
  const closeFailed = new Error("close failed");
  function* letters() {
    try {
      yield "a";
      yield "b";
    } finally {
      // oxlint-disable-next-line no-unsafe-finally
      throw closeFailed; // closing it fails
    }
  }

  test("the native helpers throw that error", () => {
    const firstLetter = () =>
      Iterator.from([1]).flatMap(letters).take(1).toArray(); // "a" is enough, so letters() is closed
    expect(firstLetter).toThrow(closeFailed);
  });

  test("Yielded should throw it too", async () => {
    const firstLetter = Yielded(
      [1],
      Yielded.flatMap(letters),
      Yielded.take(1), // "a" is enough, so letters() is closed
    ).toArray();
    await expect(firstLetter).rejects.toBe(closeFailed); // today it resolves with ["a"]: the error is dropped
  });
});

describe.each([
  [{}],
  [{ concurrent: [2, "one-per-step"] }],
  [{ concurrent: [3, "one-per-step"] }],
  [{ concurrent: [5, "one-per-step"] }],
  [{ concurrent: 2 }],
  [{ concurrent: 3 }],
  [{ concurrent: 5 }],
  [{ concurrent: [2, "unordered"] }],
  [{ concurrent: [3, "unordered"] }],
  [{ concurrent: [5, "unordered"] }],
] as const)("closing an operator fails, with %j", (options) => {
  const closeFailed = new Error("close failed");
  const source = [1, 2, 3, 4, 5, 6];
  /** Gives n * 10 + 1 and n * 10 + 2, and fails when it is closed before its end. */
  const pair = (closed: number[] = []) =>
    function open(n: number): IterableIterator<number, undefined> {
      let given = 0;
      return {
        next: () =>
          given++ < 2
            ? { done: false, value: n * 10 + given }
            : { done: true, value: undefined },
        return: () => {
          closed.push(n);
          throw closeFailed;
        },
        [Symbol.iterator]() {
          return this;
        },
      };
    };
  /** An operator of the caller's own, which fails when it is closed. */
  const failsToClose = (ms: (n: number) => number) => () => ({
    run: async function* (): IYieldedOperator<number> {
      try {
        while (true) {
          const data = yield { type: "READ" };
          await later(undefined, ms(data));
          yield { type: "WRITE", data };
        }
      } finally {
        // oxlint-disable-next-line no-unsafe-finally
        throw closeFailed;
      }
    },
  });

  test("take: the error of closing flatMap's inner iterator is thrown", async () => {
    const closed: number[] = [];
    const result = Yielded(
      source,
      Yielded.flatMap(pair(closed)),
      Yielded.take(1),
      options,
    ).toArray();
    await expect(result).rejects.toBe(closeFailed);
    expect(closed.filter((n) => n === 1)).toEqual([1]); // the one that gave the item is closed, once
  });

  test("find: the error of closing flatMap's inner iterator is thrown", async () => {
    const result = Yielded(source, Yielded.flatMap(pair()), options).find(
      (n) => n === 11,
    );
    await expect(result).rejects.toBe(closeFailed);
  });

  test("return(): it is thrown once, and a second return() answers done", async () => {
    const pipeline = Yielded(source, Yielded.flatMap(pair()), options);
    await pipeline.next();
    await expect(pipeline.return()).rejects.toBe(closeFailed);
    expect(await pipeline.return()).toEqual({ done: true, value: undefined });
  });

  test("a loop that breaks: the loop throws it", async () => {
    const reading = (async () => {
      for await (const _ of Yielded(source, Yielded.flatMap(pair()), options)) {
        break;
      }
    })();
    await expect(reading).rejects.toBe(closeFailed);
  });

  test("an async inner iterator whose return() rejects later is waited for", async () => {
    const result = Yielded(
      source,
      Yielded.flatMap((n): AsyncIterableIterator<number, undefined> => ({
        next: async () => ({ done: false as const, value: n }),
        return: async () => {
          await later(undefined, 5);
          throw closeFailed;
        },
        [Symbol.asyncIterator]() {
          return this;
        },
      })),
      Yielded.take(1),
      options,
    ).toArray();
    await expect(result).rejects.toBe(closeFailed);
  });

  test("an operator of the caller's own whose `finally` throws", async () => {
    const result = Yielded(
      source,
      failsToClose(() => 0),
      Yielded.take(1),
      options,
    ).toArray();
    await expect(result).rejects.toBe(closeFailed);
  });

  test("the same operator in the middle of a wait is waited for", async () => {
    const result = Yielded(
      source,
      failsToClose((n) => (n === 1 ? 1 : 20)), // the copies with the later items are still waiting when the first item is enough
      options,
    ).first();
    await expect(result).rejects.toBe(closeFailed);
  });

  test("a callback's error is the caller's, not the error of closing after it", async () => {
    const callbackFailed = new Error("callback failed");
    const result = Yielded(
      source,
      Yielded.flatMap(pair()),
      Yielded.map((n) => {
        if (n === 21) throw callbackFailed;
        return n;
      }),
      options,
    ).toArray();
    await expect(result).rejects.toBe(callbackFailed);
  });

  test("an abort's reason is the caller's, not the error of closing after it", async () => {
    const controller = new AbortController();
    const reading = (async () => {
      for await (const _ of Yielded(source, Yielded.flatMap(pair()), {
        signal: controller.signal,
        ...options,
      })) {
        controller.abort("enough");
      }
    })();
    await expect(reading).rejects.toBe("enough");
  });

  test("an inner iterator that is read to its end isn't closed", async () => {
    const closed: number[] = [];
    const result = await Yielded(
      [1, 2],
      Yielded.flatMap(pair(closed)),
      options,
    ).toArray();
    expect(result.toSorted((a, b) => a - b)).toEqual([11, 12, 21, 22]);
    expect(closed).toEqual([]);
  });

  describe("more than one thing to close", () => {
    /** A source and inner iterators that note when they are closed, and fail if `failing` names them. */
    const tracked = (failing: string[] = []) => {
      const order: string[] = [];
      const close = (name: string) => {
        order.push(name);
        if (failing.includes(name)) throw new Error(`${name} failed`);
        return { done: true as const, value: undefined };
      };
      let read = 0;
      const numbers: IterableIterator<number, undefined> = {
        next: () => ({ done: false, value: ++read }),
        return: () => close("source"),
        [Symbol.iterator]() {
          return this;
        },
      };
      const inner = (name: string) =>
        function open(): IterableIterator<number, undefined> {
          let given = 0;
          return {
            next: () => ({ done: false, value: ++given }),
            return: () => close(name),
            [Symbol.iterator]() {
              return this;
            },
          };
        };
      return { order, numbers, inner };
    };
    const withoutRepeats = (names: string[]) =>
      names.filter((name, index) => name !== names[index - 1]); // a step with copies closes each of them

    test("they are closed as `Iterator.from` closes them: from the reader's end up to the source", async () => {
      const native = tracked();
      Iterator.from(native.numbers)
        .flatMap(native.inner("first inner"))
        .flatMap(native.inner("second inner"))
        .take(1)
        .toArray();
      expect(native.order).toEqual(["second inner", "first inner", "source"]);

      const ours = tracked();
      await Yielded(
        ours.numbers,
        Yielded.flatMap(ours.inner("first inner")),
        Yielded.flatMap(ours.inner("second inner")),
        Yielded.take(1),
        options,
      ).toArray();
      expect(withoutRepeats(ours.order)).toEqual(native.order);
    });

    test.each([
      [["first inner", "source"], "first inner failed"],
      [["second inner", "source"], "second inner failed"],
      [["second inner", "first inner", "source"], "second inner failed"],
    ])(
      "when %j fail to close, the error is the one nearest the reader",
      async (failing, message) => {
        const native = tracked(failing);
        const nativeResult = () =>
          Iterator.from(native.numbers)
            .flatMap(native.inner("first inner"))
            .flatMap(native.inner("second inner"))
            .take(1)
            .toArray();
        expect(nativeResult).toThrow(message);
        expect(native.order).toEqual(["second inner", "first inner", "source"]); // the rest are closed too

        const ours = tracked(failing);
        const result = Yielded(
          ours.numbers,
          Yielded.flatMap(ours.inner("first inner")),
          Yielded.flatMap(ours.inner("second inner")),
          Yielded.take(1),
          options,
        ).toArray();
        await expect(result).rejects.toThrow(message);
        expect(withoutRepeats(ours.order)).toEqual(native.order);
      },
    );

    test("one is closed before the next is told to close", async () => {
      const order: string[] = [];
      let read = 0;
      const numbers: AsyncIterableIterator<number, undefined> = {
        next: async () => ({ done: false, value: ++read }),
        return: async () => {
          order.push("source");
          return { done: true, value: undefined };
        },
        [Symbol.asyncIterator]() {
          return this;
        },
      };
      const slowToClose = (): AsyncIterableIterator<number, undefined> => ({
        next: async () => ({ done: false, value: 1 }),
        return: async () => {
          order.push("inner: closing");
          await later(undefined, 10);
          order.push("inner: closed");
          return { done: true, value: undefined };
        },
        [Symbol.asyncIterator]() {
          return this;
        },
      });
      await Yielded(
        numbers,
        Yielded.flatMap(slowToClose),
        Yielded.take(1),
        options,
      ).toArray();
      expect(order.at(-1)).toBe("source");
      expect(order.at(-2)).toBe("inner: closed");
    });
  });
});

describe("written out: flatMap reads its inner iterator only as far as needed", () => {
  /** Gives "a" and "b", and counts how often it is read and closed. */
  const letters = (log: { reads: number; closes: number }) =>
    function open(): IterableIterator<string, undefined> {
      const items = ["a", "b"];
      return {
        next: () => {
          log.reads++;
          const value = items.shift();
          return value === undefined
            ? { done: true, value: undefined }
            : { done: false, value };
        },
        return: () => {
          log.closes++;
          return { done: true, value: undefined };
        },
        [Symbol.iterator]() {
          return this;
        },
      };
    };

  test("the native helpers read two letters, then close it", () => {
    const log = { reads: 0, closes: 0 };
    const result = Iterator.from([1]).flatMap(letters(log)).take(2).toArray();
    expect(result).toEqual(["a", "b"]);
    expect(log).toEqual({ reads: 2, closes: 1 }); // nobody asked for a third letter
  });

  test("Yielded should do the same", async () => {
    const log = { reads: 0, closes: 0 };
    const result = await Yielded(
      [1],
      Yielded.flatMap(letters(log)),
      Yielded.take(2),
    ).toArray();
    expect(result).toEqual(["a", "b"]);
    expect(log).toEqual({ reads: 2, closes: 1 }); // today: 3 reads, which finds the end, so it is never closed
  });
});
