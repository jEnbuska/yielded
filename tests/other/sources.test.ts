import { describe, expect, test } from "vitest";
import { Yielded } from "../../src/index.ts";

describe("sources", () => {
  const numbers = [1, 2, 3];
  function* generatorFunction() {
    yield* numbers;
  }

  test("array", () => {
    expect(Yielded.from(numbers).toArray()).toStrictEqual([1, 2, 3]);
  });

  test("generator function", () => {
    expect(
      Yielded.from(generatorFunction()).toArray() satisfies number[],
    ).toStrictEqual(numbers);
  });

  test("set", () => {
    expect(Yielded.from(new Set(numbers)).toArray().sort()).toStrictEqual(
      [1, 2, 3].sort(),
    );
  });

  test.skipIf(!global.Iterator)("Iterator", () => {
    expect(
      Yielded.from(Iterator.from(numbers)).toArray() satisfies number[],
    ).toStrictEqual(numbers);
  });

  test("both sync and async iterable: the sync iterator, as the type says (#163)", () => {
    const both = {
      *[Symbol.iterator]() {
        yield "sync";
      },
      async *[Symbol.asyncIterator]() {
        yield "async";
      },
    };
    const result = Yielded.from(both).toArray() satisfies string[];
    expect(result).not.toBeInstanceOf(Promise);
    expect(result).toStrictEqual(["sync"]);
  });

  describe("promise", () => {
    async function* asyncGeneratorFunction() {
      yield* numbers;
    }

    const flows = {
      async: <T>(source: Promise<Iterable<T> | AsyncIterable<T>>) =>
        Yielded.from(source as Promise<Iterable<T>>).toArray(),
      parallel: <T>(source: Promise<Iterable<T> | AsyncIterable<T>>) =>
        Yielded.from(source as Promise<Iterable<T>>)
          .parallel(2)
          .toArray(),
    };

    describe.each(Object.entries(flows))("%s", (flow, toArray) => {
      const sorted = (array: number[]) =>
        flow === "parallel" ? array.toSorted() : array;

      test("of an array", async () => {
        expect(sorted(await toArray(Promise.resolve(numbers)))).toStrictEqual(
          numbers,
        );
      });

      test("of a Set", async () => {
        expect(
          sorted(await toArray(Promise.resolve(new Set(numbers)))),
        ).toStrictEqual(numbers);
      });

      test("of an async iterable", async () => {
        expect(
          sorted(await toArray(Promise.resolve(asyncGeneratorFunction()))),
        ).toStrictEqual(numbers);
      });

      test("of a single non-iterable value", async () => {
        // Not in the overloads, but `from` yields a non-iterable result as
        // a single item.
        expect(
          await toArray(Promise.resolve(1) as unknown as Promise<number[]>),
        ).toStrictEqual([1]);
      });

      test("rejected", async () => {
        const error = new Error("rejected");
        await expect(toArray(Promise.reject(error))).rejects.toBe(error);
      });
    });
  });
});
