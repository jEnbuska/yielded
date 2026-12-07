import { describe, expect, test, vi } from "vitest";
import { Yielded } from "../../index.ts";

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

      test("of an empty string, as an empty source (#346)", async () => {
        expect(
          await toArray(Promise.resolve("") as unknown as Promise<string[]>),
        ).toStrictEqual([]);
      });

      test("of a plain iterator, as Iterator.from reads it (#162)", async () => {
        const iterator = numbers[Symbol.iterator]();
        const plain = { next: () => iterator.next() };
        expect(
          sorted(await toArray(Promise.resolve(plain as unknown as number[]))),
        ).toStrictEqual(numbers);
      });

      test("rejected", async () => {
        const error = new Error("rejected");
        await expect(toArray(Promise.reject(error))).rejects.toBe(error);
      });
    });
  });

  describe("a string, iterated by its characters, as Iterator.from reads it (#346)", () => {
    test.each([
      ["sync", (source: string) => Yielded.from(source).toArray()],
      ["async", (source: string) => Yielded.from(source).awaited().toArray()],
      [
        "parallel",
        (source: string) => Yielded.from(source).parallel(2).toArray(),
      ],
    ])("%s", async (_flow, toArray) => {
      expect((await toArray("ab")).toSorted()).toStrictEqual(["a", "b"]);
      expect(await toArray("")).toStrictEqual([]);
    });
  });

  describe("a plain iterator, as Iterator.from reads it (#162)", () => {
    function plainIterator(values: number[]) {
      const log = { closed: false };
      let index = 0;
      const iterator = {
        next: (): IteratorResult<number> =>
          index < values.length
            ? { value: values[index++]!, done: false }
            : { value: undefined, done: true },
        return: (): IteratorResult<number> => {
          log.closed = true;
          return { value: undefined, done: true };
        },
      };
      return { iterator, log };
    }

    test("is iterated in the sync flow", () => {
      const { iterator } = plainIterator(numbers);
      expect(
        Yielded.from(iterator as unknown as Iterable<number>).toArray(),
      ).toStrictEqual(numbers);
    });

    test("is closed when the pipeline stops early", () => {
      const { iterator, log } = plainIterator(numbers);
      expect(
        Yielded.from(iterator as unknown as Iterable<number>)
          .take(1)
          .toArray(),
      ).toStrictEqual([1]);
      expect(log.closed).toBe(true);
    });
  });

  describe("a value that isn't a source throws a TypeError when from is called (#162)", () => {
    test.each([
      ["a number", 5, /^Yielded\.from\b.* 5$/],
      ["null", null, /^Yielded\.from\b.* null$/],
      ["undefined", undefined, /^Yielded\.from\b.* undefined$/],
      ["a boolean", true, /^Yielded\.from\b.* true$/],
    ])("%s", (_name, value, message) => {
      const from = () => Yielded.from(value as unknown as Iterable<unknown>);
      expect(from).toThrow(TypeError);
      expect(from).toThrow(message);
    });
  });

  // `Iterator.from` takes any object as an iterator, reads its `next` once
  // without checking it, and the first read throws (#411).
  describe("an object that isn't an iterator throws a TypeError at its first read, as Iterator.from does (#411)", () => {
    test.each([
      ["a plain object", { a: 1 }],
      ["an object whose next isn't a function", { next: 1 }],
    ])("%s", (_name, value) => {
      const native = Iterator.from(value as unknown as Iterator<unknown>);
      expect(() => native.toArray()).toThrow(TypeError);

      const yielded = Yielded.from(value as unknown as Iterator<unknown>);
      expect(() => yielded.toArray()).toThrow(TypeError);
    });
  });

  describe("a source whose iterator isn't an object throws a TypeError when from is called, as Iterator.from does (#398)", () => {
    const sources = {
      "[Symbol.iterator]()": (method: () => unknown) => ({
        [Symbol.iterator]: method,
      }),
      "[Symbol.asyncIterator]()": (method: () => unknown) => ({
        [Symbol.asyncIterator]: method,
      }),
    };

    const iterators: [string, unknown, string][] = [
      ["a number", 5, "5"],
      ["null", null, "null"],
      ["undefined", undefined, "undefined"],
      ["a string", "ab", '"ab"'],
    ];

    describe.each(Object.entries(sources))("%s", (name, sourceOf) => {
      test.each(iterators)("returning %s", (_name, iterator, shown) => {
        const method = vi.fn<() => unknown>(() => iterator);
        const from = () =>
          Yielded.from(sourceOf(method) as unknown as Iterable<unknown>);
        expect(from).toThrow(TypeError);
        expect(from).toThrow(
          `Yielded.from(source): source${name} must return an object, but got ${shown}`,
        );
      });

      test("calls the method once", () => {
        const method = vi.fn<() => unknown>(() => 5);
        expect(() =>
          Yielded.from(sourceOf(method) as unknown as Iterable<unknown>),
        ).toThrow(TypeError);
        expect(method).toHaveBeenCalledOnce();
      });
    });
  });

  describe("a signal that isn't an AbortSignal throws a TypeError when from is called (#365)", () => {
    async function* asyncNumbers() {
      yield* numbers;
    }

    const sources = {
      "a sync source": () => numbers,
      "an async source": () => asyncNumbers(),
      "a Promise": () => Promise.resolve(numbers),
    };

    const signals: [string, unknown, RegExp][] = [
      ["a plain object", {}, /^Yielded\.from\b.*signal.* \[object Object\]$/],
      ["a number", 5, /^Yielded\.from\b.*signal.* 5$/],
      ["null", null, /^Yielded\.from\b.*signal.* null$/],
    ];

    describe.each(Object.entries(sources))("%s", (_source, source) => {
      test.each(signals)("%s", (_name, signal, message) => {
        const from = () =>
          Yielded.from(source() as Iterable<number>, {
            signal: signal as AbortSignal,
          });
        expect(from).toThrow(TypeError);
        expect(from).toThrow(message);
      });

      test("undefined gives no signal", async () => {
        const pipeline = Yielded.from(source() as Iterable<number>, {
          signal: undefined,
        });
        expect(await pipeline.toArray()).toStrictEqual(numbers);
      });
    });
  });
});
