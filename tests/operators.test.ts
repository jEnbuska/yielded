import { describe, expect, test } from "vitest";
import { Yielded, type IYieldedOperator } from "../src/index.ts";
import { later, sources, tracked } from "./utils.ts";

// What each operator gives, over a sync and an async source, and what it
// gives inside `Yielded.resolve(…)`.

const numbers = [1, 2, 3, 4, 5, 6];

describe.each(sources)("operators over a $kind source", ({ pipe }) => {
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
  ])("flat(%s) flattens the items that are arrays", async (depth, expected) => {
    const nested = [[1, 2], [3, [4, [5]]], 6];
    expect(await pipe(nested, Yielded.flat(depth)).toArray()).toEqual(expected);
  });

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
    expect(await result.toArray()).toEqual([1, 1, 2]);
  });

  test("mapPairwise gives its mapper each item and the one before it", async () => {
    const result = pipe(
      [1, 2, 4, 8],
      Yielded.mapPairwise((previous: number, next: number) => next - previous),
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
});

describe("batch", () => {
  test("rejects with the error its predicate throws, not with its last group", async () => {
    const error = new Error("predicate");
    const fail = () => {
      throw error;
    };
    const result = Yielded([1, 2], Yielded.batch(fail)).toArray();
    await expect(result).rejects.toBe(error);
    const resolved = Yielded([1, 2], Yielded.resolve(Yielded.batch(fail)));
    await expect(resolved.toArray()).rejects.toBe(error);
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

describe("resolve awaits what an operator's callback gives", () => {
  test("map, mapPairwise and flatMap: each item they give", async () => {
    const mapped = Yielded(
      [1, 2],
      Yielded.resolve(Yielded.map((n) => later(n * 2))),
    );
    expect(await mapped.toArray()).toEqual([2, 4]);
    const pairs = Yielded(
      [1, 2, 4],
      Yielded.resolve(Yielded.mapPairwise(async (a, b) => b - a)),
    );
    expect(await pairs.toArray()).toEqual([1, 2]);
    const flat = Yielded(
      [1, 2],
      Yielded.resolve(Yielded.flatMap((n) => [later(n), later(n * 10)])),
    );
    expect(await flat.toArray()).toEqual([1, 10, 2, 20]);
  });

  test("filter and takeWhile: their predicate's answer", async () => {
    const even = Yielded(
      [1, 2, 3, 4],
      Yielded.resolve(Yielded.filter((n) => later(n % 2 === 0))),
    );
    expect(await even.toArray()).toEqual([2, 4]);
    const { source, log } = tracked();
    const low = Yielded(
      source,
      Yielded.resolve(Yielded.takeWhile((n) => later(n < 3))),
    );
    expect(await low.toArray()).toEqual([1, 2]);
    expect(log).toEqual({ reads: 3, closed: true });
  });

  test("batch: its predicate's answer, and the last group is still given", async () => {
    const groups = Yielded(
      [1, 2, 3],
      Yielded.resolve(Yielded.batch((group) => later(group.length < 2))),
    );
    expect(await groups.toArray()).toEqual([[1, 2], [3]]);
  });

  test("tap: its callback, before the item is given on", async () => {
    const order: string[] = [];
    const result = Yielded(
      [1, 2],
      Yielded.resolve(
        Yielded.tap(async (n) => {
          await later(undefined, 5);
          order.push(`tapped ${n}`);
        }),
      ),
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
    const result = Yielded([1, 2], Yielded.resolve(Yielded.map(thenable)));
    expect(await result.toArray()).toEqual([2, 4]);
  });

  test("an operator that gives no Promise runs as it would on its own", async () => {
    const { source, log } = tracked();
    const result = Yielded(source, Yielded.resolve(Yielded.take(2)));
    expect(await result.toArray()).toEqual([1, 2]);
    expect(log).toEqual({ reads: 2, closed: true });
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
    ["resolve", Yielded.resolve],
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
  const refusing = () =>
    function* (): IYieldedOperator<number> {
      refuse();
      yield { type: "READ" };
    };
  test.each([
    ["on its own", () => refusing],
    ["in a resolve", () => Yielded.resolve(refusing)],
    [
      "in a block",
      () => Yielded.compose(refusing, { concurrent: [2, "unordered"] }),
    ],
  ])(
    "an operator that throws at the start %s closes the source it was given",
    (_where, create) => {
      const { source, log } = tracked([1, 2]);
      source.next();
      expect(() => Yielded(source, create())).toThrow(RangeError);
      expect(log.closed).toBe(true);
    },
  );

  test("one that throws at the start after a block leaves nothing running", async () => {
    const errors: unknown[] = [];
    const onError = (error: unknown) => errors.push(error);
    process.on("uncaughtException", onError);
    try {
      const block = Yielded.compose(
        Yielded.map((n: number) => n),
        { concurrent: [2, "unordered"] },
      );
      expect(() => Yielded([1], Yielded.resolve(block), refusing)).toThrow(
        RangeError,
      );
      await later(undefined, 5);
      expect(errors).toEqual([]);
    } finally {
      process.off("uncaughtException", onError);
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
