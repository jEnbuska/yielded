import { getEventListeners } from "node:events";
import { describe, expect, expectTypeOf, test } from "vitest";
import { type IAsyncYielded, type IYielded, Yielded } from "../../src/index.ts";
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

  describe("the middleware's second argument is the pipeline's signal", () => {
    const abortReason = new Error("aborted by the test");

    test("types: AbortSignal | undefined, in the sync and async flows", () => {
      type AsyncMiddleware = Parameters<IAsyncYielded<number>["lift"]>[0];
      type SyncMiddleware = Parameters<IYielded<number>["lift"]>[0];
      expectTypeOf<Parameters<AsyncMiddleware>>().toEqualTypeOf<
        [
          generator: Parameters<AsyncMiddleware>[0],
          signal: AbortSignal | undefined,
        ]
      >();
      expectTypeOf<Parameters<SyncMiddleware>>().toEqualTypeOf<
        [
          generator: Parameters<SyncMiddleware>[0],
          signal: AbortSignal | undefined,
        ]
      >();
    });

    test("sync, before awaited({ signal }): gets that signal and sees it abort", async () => {
      const controller = new AbortController();
      let received: unknown = "not called";
      const seen: Array<[number, boolean | undefined]> = [];
      const result = Yielded.from([1, 2, 3, 4])
        .map((n) => {
          if (n === 2) controller.abort(abortReason);
          return n;
        })
        .lift(function* (generator, signal) {
          received = signal;
          for (const next of generator) {
            seen.push([next, signal?.aborted]);
            yield next;
          }
        })
        .awaited({ signal: controller.signal })
        .toArray();
      await expect(result).rejects.toBe(abortReason);
      expect(received).toBe(controller.signal);
      // It saw the abort on item 2, and wasn't pulled again after it.
      expect(seen).toStrictEqual([
        [1, false],
        [2, true],
      ]);
    });

    test("sync, before parallel(n, { signal })", async () => {
      const { signal } = new AbortController();
      let received: unknown = "not called";
      const result = await Yielded.from([1, 2])
        .lift(function* (generator, signal) {
          received = signal;
          yield* generator;
        })
        .parallel(2, { signal })
        .toArray();
      expect(result.toSorted()).toStrictEqual([1, 2]);
      expect(received).toBe(signal);
    });

    test("sync, in a pipeline that stays sync: undefined", () => {
      let received: unknown = "not called";
      const result = Yielded.from([1, 2])
        .lift(function* (generator, signal) {
          received = signal;
          yield* generator;
        })
        .toArray();
      expect(result).toStrictEqual([1, 2]);
      expect(received).toBeUndefined();
    });

    test("given to Yielded.from for an async source", async () => {
      const { signal } = new AbortController();
      let received: unknown = "not called";
      const result = await Yielded.from(
        (async function* () {
          yield* [1, 2];
        })(),
        { signal },
      )
        .lift(async function* (generator, signal) {
          received = signal;
          yield* generator;
        })
        .toArray();
      expect(result).toStrictEqual([1, 2]);
      expect(received).toBe(signal);
    });

    test("given to awaited()", async () => {
      const { signal } = new AbortController();
      let received: unknown = "not called";
      const result = await Yielded.from([1, 2])
        .awaited({ signal })
        .lift(async function* (generator, signal) {
          received = signal;
          yield* generator;
        })
        .toArray();
      expect(result).toStrictEqual([1, 2]);
      expect(received).toBe(signal);
    });

    test("given to a parallel() after lift", async () => {
      const { signal } = new AbortController();
      let received: unknown = "not called";
      const result = await Yielded.from([1, 2])
        .awaited()
        .lift(async function* (generator, signal) {
          received = signal;
          yield* generator;
        })
        .parallel(1, { signal })
        .toArray();
      expect(result).toStrictEqual([1, 2]);
      expect(received).toBe(signal);
    });

    test("undefined when the pipeline has no signal", async () => {
      let received: unknown = "not called";
      await Yielded.from([1])
        .awaited()
        .lift(async function* (generator, signal) {
          received = signal;
          yield* generator;
        })
        .toArray();
      expect(received).toBeUndefined();
    });

    test("the middleware can stop what it waits on", async () => {
      const controller = new AbortController();
      let stopped: unknown;
      const result = Yielded.from([1, 2, 3])
        .awaited({ signal: controller.signal })
        .lift(async function* (generator, signal) {
          for await (const next of generator) {
            // Work that ends on the signal's abort, as fetch(url, { signal })
            // does.
            await new Promise((resolve, reject) => {
              const timeout = setTimeout(resolve, 1000);
              signal?.addEventListener(
                "abort",
                () => {
                  clearTimeout(timeout);
                  stopped = signal.reason;
                  reject(signal.reason);
                },
                { once: true },
              );
            });
            yield next;
          }
        })
        .toArray();
      setTimeout(() => controller.abort(abortReason), 5);
      await expect(result).rejects.toBe(abortReason);
      expect(stopped).toBe(abortReason);
      expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
    });

    test("a middleware that takes only the generator still works", async () => {
      const { signal } = new AbortController();
      expect(
        Yielded.from([1, 2])
          .lift((generator) => generator.map((n) => n * 2))
          .toArray(),
      ).toStrictEqual([2, 4]);
      expect(
        await Yielded.from([1, 2])
          .lift((generator) => generator.map((n) => n * 2))
          .awaited({ signal })
          .toArray(),
      ).toStrictEqual([2, 4]);
      expect(
        await Yielded.from([1, 2])
          .awaited({ signal })
          .lift(async function* (generator) {
            for await (const next of generator) yield next * 2;
          })
          .toArray(),
      ).toStrictEqual([2, 4]);
    });
  });
});
