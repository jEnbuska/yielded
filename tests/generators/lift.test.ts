import { describe, expect, test } from "vitest";
import { Yielded } from "../../src/index.ts";
describe("lift", () => {
  test("lift mapper", () => {
    const array = Yielded.from([1, 2, 3])
      .lift(function* multiplyByTwo(generator) {
        for (const next of generator) {
          yield next * 2;
        }
      })
      .toArray();
    expect(array).toStrictEqual([2, 4, 6]);
  });

  test("lift filter", () => {
    const array = Yielded.from([-2, 1, 2, -3, 4])
      .lift(function* filterNegatives(generator) {
        for (const next of generator) {
          if (next < 0) continue;
          yield next;
        }
      })
      .toArray();
    expect(array).toStrictEqual([1, 2, 4]);
  });

  test("lift aggregate", () => {
    const text = Yielded.from(
      (function* () {
        yield* ["a", "b", "c"];
      })(),
    )
      .lift(function* joinStrings(generator) {
        const acc: string[] = [];
        for (const next of generator) {
          acc.push(next);
        }
        yield acc.join(".");
      })
      .first() satisfies string | undefined;
    expect(text).toBe("a.b.c");
  });

  test("lift async", async () => {
    const text = (await Yielded.from(
      (async function* () {
        yield "a";
        yield "b";
        yield "c";
      })(),
    )
      .lift(async function* joinStrings(generator) {
        const acc: string[] = [];
        for await (const next of generator) {
          acc.push(next);
        }
        yield acc.join(".");
      })
      .toArray()) satisfies string[];
    expect(text).toStrictEqual(["a.b.c"]);
  });

  describe("a middleware that returns the generator it was given", () => {
    test("sync: toArray", () => {
      expect(
        Yielded.from([1, 2, 3])
          .lift((generator) => generator)
          .toArray(),
      ).toStrictEqual([1, 2, 3]);
    });

    test("sync: find", () => {
      expect(
        Yielded.from([1, 2, 3])
          .lift((generator) => generator)
          .find((n) => n === 2),
      ).toBe(2);
    });

    test("sync: breaking out of for...of closes the source", () => {
      const log: string[] = [];
      function* source() {
        try {
          yield* [1, 2, 3];
        } finally {
          log.push("finally");
        }
      }
      for (const _ of Yielded.from(source()).lift((generator) => generator)) {
        break;
      }
      expect(log).toStrictEqual(["finally"]);
    });

    test("async: toArray", async () => {
      expect(
        await Yielded.from([1, 2, 3])
          .awaited()
          .lift((generator) => generator)
          .toArray(),
      ).toStrictEqual([1, 2, 3]);
    });
  });

  describe("calls the middleware when the pipeline is pulled", () => {
    test("sync", () => {
      const log: string[] = [];
      const yielded = Yielded.from([1, 2]).lift((generator) => {
        log.push("middleware called");
        return generator.map((n) => n * 2);
      });
      expect(log).toStrictEqual([]);
      expect(yielded.toArray()).toStrictEqual([2, 4]);
      expect(log).toStrictEqual(["middleware called"]);
    });

    test("sync: a middleware that pulls outside a generator body", () => {
      let pulled = 0;
      const yielded = Yielded.from(
        (function* () {
          pulled++;
          yield* [1, 2];
        })(),
      ).lift((generator) => {
        generator.next();
        return generator;
      });
      expect(pulled).toBe(0);
      expect(yielded.toArray()).toStrictEqual([2]);
      expect(pulled).toBe(1);
    });

    test("async", async () => {
      const log: string[] = [];
      const yielded = Yielded.from([1, 2])
        .awaited()
        .lift(async function* (generator) {
          log.push("middleware called");
          yield* generator;
        });
      expect(log).toStrictEqual([]);
      expect(await yielded.toArray()).toStrictEqual([1, 2]);
      expect(log).toStrictEqual(["middleware called"]);
    });
  });
});
