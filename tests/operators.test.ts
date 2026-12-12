import { describe, expect, test } from "vitest";
import { Yielded } from "../src/index.ts";
import { flows, tracked } from "./utils.ts";

// What each operator gives, in a sync pipeline and after `Yielded.await()`.

const numbers = [1, 2, 3, 4, 5, 6];

describe.each(flows)("operators in a $flow pipeline", ({ pipe }) => {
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

describe("an operator's arguments", () => {
  test.each([
    ["take", () => Yielded.take(-1)],
    ["take", () => Yielded.take(NaN)],
    ["drop", () => Yielded.drop(-1)],
    ["dropLast", () => Yielded.dropLast(-1)],
  ])("%s throws a RangeError for a count it can't use", (name, create) => {
    expect(() => Yielded([1], create())).toThrow(RangeError);
    expect(() => Yielded([1], create())).toThrow(`${name}(count)`);
  });

  test.each([
    ["map", Yielded.map],
    ["filter", Yielded.filter],
    ["tap", Yielded.tap],
    ["takeWhile", Yielded.takeWhile],
    ["flatMap", Yielded.flatMap],
    ["mapPairwise", Yielded.mapPairwise],
    ["batch", Yielded.batch],
  ] as [string, (callback: any) => any][])(
    "%s throws a TypeError for a callback that isn't a function",
    (name, create) => {
      expect(() => Yielded([1], create("no"))).toThrow(TypeError);
      expect(() => Yielded([1], create("no"))).toThrow(`${name}(`);
    },
  );

  test("a refused argument closes the source it was given", () => {
    const { source, log } = tracked([1, 2]);
    source.next();
    expect(() => Yielded(source, Yielded.take(-1))).toThrow(RangeError);
    expect(log.closed).toBe(true);
  });

  test("flatMap throws a TypeError for a mapper that returns a string or a plain value", () => {
    const text = Yielded(
      [1],
      Yielded.flatMap(() => "ab" as unknown as string[]),
    );
    expect(() => text.toArray()).toThrow(TypeError);
    const plain = Yielded(
      [1],
      Yielded.flatMap((n) => n as unknown as number[]),
    );
    expect(() => plain.toArray()).toThrow("flatMap(mapper)");
  });
});
