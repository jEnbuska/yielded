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

      test("of a non-iterable value rejects with a TypeError (#162)", async () => {
        const rejection = toArray(
          Promise.resolve(5) as unknown as Promise<number[]>,
        );
        await expect(rejection).rejects.toThrow(TypeError);
        await expect(rejection).rejects.toThrow(/^Yielded\.from\b.* 5$/);
      });

      test("of an iterator that isn't iterable rejects with a TypeError (#162)", async () => {
        const iterator = { next: () => ({ value: 1, done: false }) };
        const rejection = toArray(
          Promise.resolve(iterator) as unknown as Promise<number[]>,
        );
        await expect(rejection).rejects.toThrow(TypeError);
        await expect(rejection).rejects.toThrow(
          /^Yielded\.from\b.* \[object Object\]$/,
        );
      });

      test("rejected", async () => {
        const error = new Error("rejected");
        await expect(toArray(Promise.reject(error))).rejects.toBe(error);
      });
    });
  });

  describe("a value that isn't a source throws a TypeError when from is called (#162)", () => {
    test.each([
      ["a number", 5, /^Yielded\.from\b.* 5$/],
      ["a plain object", { a: 1 }, /^Yielded\.from\b.* \[object Object\]$/],
      [
        "an iterator that isn't iterable",
        { next: () => ({ value: 1, done: false }) },
        /^Yielded\.from\b.* \[object Object\]$/,
      ],
      ["null", null, /^Yielded\.from\b.* null$/],
      ["undefined", undefined, /^Yielded\.from\b.* undefined$/],
      ["a boolean", true, /^Yielded\.from\b.* true$/],
    ])("%s", (_name, value, message) => {
      const from = () => Yielded.from(value as unknown as Iterable<unknown>);
      expect(from).toThrow(TypeError);
      expect(from).toThrow(message);
    });
  });
});
