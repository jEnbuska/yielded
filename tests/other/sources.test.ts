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

  test("a Promise of an array is a type error, and works once awaited", async () => {
    const promise = Promise.resolve(numbers);
    // @ts-expect-error a Promise is not a source
    Yielded.from(promise);
    expect(
      Yielded.from(await promise).toArray() satisfies number[],
    ).toStrictEqual(numbers);
  });
});
