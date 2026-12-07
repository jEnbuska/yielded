import { describe, expect, expectTypeOf, test, vi } from "vitest";
import { Yielded } from "../../../index.ts";
import {
  createTestSets,
  handleExpect,
} from "../../../../tests/utils/createTestSets.ts";
import { delay } from "../../../../tests/utils/delay.ts";
import { tracked } from "../../../../tests/utils/inputs.ts";

describe("flatMap", () => {
  // Like the native Iterator.prototype.flatMap, a mapper that returns
  // anything but an iterable or an iterator throws.
  describe("non iterable throws a TypeError", () => {
    createTestSets([1, 2, 3]).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        async function apply() {
          // @ts-expect-error a number is not an iterable
          return yielded.flatMap((next) => next).toArray();
        }
        await expect(apply()).rejects.toThrow(TypeError);
      });
    });
  });

  describe("string throws a TypeError", () => {
    createTestSets(["ab", "cd"]).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        async function apply() {
          // @ts-expect-error the native flatMap rejects a string, and so do the types
          return yielded.flatMap((next) => next).toArray();
        }
        await expect(apply()).rejects.toThrow(TypeError);
      });
    });
  });

  // The native flatMap accepts any object that is iterable, a function
  // included (#187).
  describe("iterable function", () => {
    const iterableFn = () =>
      Object.assign(() => 0, {
        *[Symbol.iterator]() {
          yield "a";
        },
      });
    createTestSets([1, 2]).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        const result = await yielded.flatMap(iterableFn).toArray();
        expect(result).toStrictEqual(["a", "a"]);
      });
    });
  });

  test("sync non iterable throws a TypeError", () => {
    expect(() =>
      Yielded.from([1, 2, 3])
        // @ts-expect-error a number is not an iterable
        .flatMap((it) => it)
        .toArray(),
    ).toThrow(TypeError);
  });

  describe("from a Promise of an iterable", () => {
    const expected = [1, 10, 2, 20, 3, 30];
    createTestSets([1, 2, 3]).allAsyncModes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        const result = (await yielded
          .flatMap(async (n) => [n, Promise.resolve(n * 10)])
          .toArray()) satisfies number[];
        await handleExpect(mode, result, expected);
      });
    });
  });

  // The async and parallel flows await the items, whether the mapper returns
  // an iterable of Promises or a Promise of one.
  describe("output types", () => {
    test("sync", () => {
      expectTypeOf(
        Yielded.from([1, 2])
          .flatMap((n) => [n])
          .toArray(),
      ).toEqualTypeOf<number[]>();
      expectTypeOf(
        Yielded.from([1, 2])
          .flatMap(function* (n) {
            yield String(n);
          })
          .toArray(),
      ).toEqualTypeOf<string[]>();
    });

    test("sync rejects a string", () => {
      // An array of strings is fine, a string isn't
      expectTypeOf(
        Yielded.from(["ab"])
          .flatMap((s) => [s])
          .toArray(),
      ).toEqualTypeOf<string[]>();
      expect(() =>
        Yielded.from(["ab"])
          // @ts-expect-error a string is rejected
          .flatMap((s) => s)
          .toArray(),
      ).toThrow(TypeError);
    });

    const flows = {
      async: () => Yielded.from([1, 2]).awaited(),
      parallel: () => Yielded.from([1, 2]).parallel(2),
    };
    Object.entries(flows).forEach(([flow, create]) => {
      test(flow, async () => {
        expectTypeOf(
          await create()
            .flatMap((n) => [n])
            .toArray(),
        ).toEqualTypeOf<number[]>();
        expectTypeOf(
          await create()
            .flatMap((n) => [Promise.resolve(n)])
            .toArray(),
        ).toEqualTypeOf<number[]>();
        expectTypeOf(
          await create()
            .flatMap(async (n) => [n])
            .toArray(),
        ).toEqualTypeOf<number[]>();
        expectTypeOf(
          await create()
            .flatMap(async (n) => [Promise.resolve(n)])
            .toArray(),
        ).toEqualTypeOf<number[]>();
        expectTypeOf(
          await create()
            .flatMap(function* (n) {
              yield Promise.resolve(n);
            })
            .toArray(),
        ).toEqualTypeOf<number[]>();
        expectTypeOf(
          await create()
            .flatMap(async function* (n) {
              yield Promise.resolve(n);
            })
            .toArray(),
        ).toEqualTypeOf<number[]>();
        await expect(
          create()
            // @ts-expect-error a Promise of a string is rejected
            .flatMap(async (n) => String(n))
            .toArray(),
        ).rejects.toThrow(TypeError);
      });
    });
  });

  // #188: the parallel flow doesn't drain one inner iterable before the
  // others, before or after the source ends.
  describe("parallel: inner iterables take turns when their items are ready", () => {
    test("arrays", async () => {
      const result = await Yielded.from([1, 2])
        .parallel(3)
        .flatMap((n) => [n, n * 10, n * 100])
        .toArray();
      expect(result).toStrictEqual([1, 2, 10, 20, 100, 200]);
    });
    test("generators", async () => {
      const result = await Yielded.from([1, 2])
        .parallel(3)
        .flatMap(function* (n) {
          yield n;
          yield n * 10;
          yield n * 100;
        })
        .toArray();
      expect(result).toStrictEqual([1, 2, 10, 20, 100, 200]);
    });
  });
  describe("from nested arrays", () => {
    const expected = [[1, 2], 3, [4, 5]] satisfies Array<number | number[]>;
    createTestSets([[[1, 2]], [], [3, [4, 5]]]).modes.forEach(
      ({ mode, yielded }) => {
        test(mode, async () => {
          const result = (await yielded
            .flatMap((next) => next)
            .toArray()) satisfies Array<number | number[]>; // [[1,2],3,[4,5]]
          await handleExpect(mode, result, expected);
        });
      },
    );
  });

  describe("from empty", () => {
    createTestSets([]).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        const result = (await yielded
          .flatMap((n) => (n % 2 ? new Set([n, n * 10]) : [n]))
          .toArray()) satisfies number[]; // [1, 10, 2, 3, 30]

        expect(result).toStrictEqual([]);
      });
    });
  });

  describe("from Set", () => {
    const expected = [1, 10, 2, 3, 30];
    createTestSets([1, 2, 3]).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        const result = (await yielded
          .flatMap((n) => (n % 2 ? new Set([n, n * 10]) : [n]))
          .toArray()) satisfies number[]; // [1, 10, 2, 3, 30]

        await handleExpect(mode, result, expected);
      });
    });
  });

  // Like the native flatMap, stopping early calls return() on an open inner
  // iterator that isn't iterable (#183).
  describe("stopping early closes a plain inner iterator", () => {
    const createInner =
      (log: string[]) =>
      (x: number): Iterator<number> => {
        let i = 0;
        return {
          next: () => ({ value: x, done: i++ > 3 }),
          return: () => {
            log.push(`inner return ${x}`);
            return { done: true, value: undefined };
          },
        };
      };
    createTestSets([1, 2]).orderedModes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        const log: string[] = [];
        const result = await yielded
          .flatMap(createInner(log))
          .take(1)
          .toArray();
        expect(result).toStrictEqual([1]);
        expect(log).toStrictEqual(["inner return 1"]);
      });
    });
  });

  // Like the native flatMap, an inner iterator whose next() threw isn't
  // closed: the error reaches the caller and the source is closed, but the
  // inner's return() isn't called (#399). Node 24's `for await` calls it on a
  // sync iterable whose next() threw, so an inner iterable is tested too.
  describe("an inner iterator whose next() threw isn't closed", () => {
    const createInner = (log: string[]): Iterator<number> => ({
      next() {
        throw new Error("read");
      },
      return() {
        log.push("inner return");
        return { done: true, value: undefined };
      },
    });
    const mappers = {
      iterator: (log: string[]) => () => createInner(log),
      iterable: (log: string[]) => (): Iterable<number> => ({
        [Symbol.iterator]: () => createInner(log),
      }),
    };
    type IMapper = () => Iterator<number> | Iterable<number>;
    const runs = {
      sync: (source: Iterable<number>, mapper: IMapper) =>
        Yielded.from(source).flatMap(mapper).toArray(),
      async: (source: Iterable<number>, mapper: IMapper) =>
        Yielded.from(source).awaited().flatMap(mapper).toArray(),
      "parallel(1)": (source: Iterable<number>, mapper: IMapper) =>
        Yielded.from(source).parallel(1).flatMap(mapper).toArray(),
      "parallel(2)": (source: Iterable<number>, mapper: IMapper) =>
        Yielded.from(source).parallel(2).flatMap(mapper).toArray(),
    };
    Object.entries(runs).forEach(([flow, run]) => {
      Object.entries(mappers).forEach(([shape, mapper]) => {
        test(`${flow}, inner ${shape}`, async () => {
          const log: string[] = [];
          const source = tracked([1, 2]);
          async function apply() {
            return run(source.sync(), mapper(log));
          }
          await expect(apply()).rejects.toThrow("read");
          await vi.waitFor(() => expect(source.log.closed).toBe(true));
          // Let the pipeline finish closing before checking nothing closed
          // the inner iterator.
          await delay(undefined, 5);
          expect(log).toStrictEqual([]);
        });
      });
    });
  });

  // The parallel flow closes its in-flight inner iterators when it stops
  // early (#184), and wraps a plain one with a return() that forwards to it
  // (#183). Which inner iterators start depends on timing, so every one whose
  // next() ran must be closed.
  describe("parallel: stopping early closes every started plain inner iterator", () => {
    [1, 3].forEach((concurrency) => {
      test(`parallel(${concurrency})`, async () => {
        const started = new Set<number>();
        const closed: number[] = [];
        const result = await Yielded.from([1, 2, 3])
          .parallel(concurrency)
          .flatMap((x): Iterator<number> => {
            let i = 0;
            return {
              next: () => {
                started.add(x);
                return { value: x, done: i++ > 3 };
              },
              return: () => {
                closed.push(x);
                return { done: true, value: undefined };
              },
            };
          })
          .take(1)
          .toArray();
        expect(result).toHaveLength(1);
        expect(started).toContain(result[0]);
        await vi.waitFor(() => {
          expect(closed.toSorted()).toStrictEqual([...started].toSorted());
        });
      });
    });
  });

  describe("generators", () => {
    const expected = [1, 10, 2, 3, 4, 5, 3, 30];
    describe("from generator", () => {
      createTestSets([1, 2, 3]).modes.forEach(({ mode, yielded }) => {
        test(mode, async () => {
          const result = (await yielded
            .flatMap(function* (n) {
              if (n % 2) return yield* new Set([n, n * 10]);
              yield n;
              yield Promise.resolve(n + 1);
              yield* [n + 2, Promise.resolve(n + 3)];
            })
            .toArray()) satisfies Array<Promise<number> | number>;
          await handleExpect(mode, result, expected);
        });
      });
    });

    describe("from async generator", () => {
      createTestSets([1, 2, 3]).allAsyncModes.forEach(({ mode, yielded }) => {
        test(mode, async () => {
          const result = (await yielded
            .flatMap(async function* (n) {
              if (n % 2) return yield* new Set([n, n * 10]);
              yield n;
              yield Promise.resolve(n + 1);
              yield* [n + 2, Promise.resolve(n + 3)];
            })
            .toArray()) satisfies number[];
          await handleExpect(mode, result, expected);
        });
      });
    });

    describe("from async generator delayed", () => {
      createTestSets([1, 2, 3]).allAsyncModes.forEach(({ mode, yielded }) => {
        test(mode, async () => {
          const result = (await yielded
            .flatMap(async function* (n) {
              if (n % 2) return yield* new Set([n, n * 10]);
              yield n;
              yield delay(n + 1, 5);
              yield* [n + 2, delay(n + 3, 5)];
            })
            .toArray()) satisfies number[];
          await handleExpect(mode, result, expected);
        });
      });
    });

    describe("from async generator delayed 2", () => {
      createTestSets([1, 2, 3]).allAsyncModes.forEach(({ mode, yielded }) => {
        test(mode, async () => {
          const result = (await yielded
            .flatMap(async function* (n) {
              if (n % 2) return yield* new Set([n, n * 10]);
              yield delay(n, 5);
              yield n + 1;
              yield* [delay(n + 2, 5), n + 3];
            })
            .toArray()) satisfies number[];
          await handleExpect(mode, result, expected);
        });
      });
    });

    describe("error from async generator", () => {
      createTestSets([1, 2, 3]).allAsyncModes.forEach(({ mode, yielded }) => {
        test(mode, async () => {
          const result = yielded
            .flatMap(async function* (n) {
              yield n;
              throw new Error("Test error");
              yield n + 1;
            })
            .toArray();
          await expect(result).rejects.toThrow("Test error");
        });
      });
    });
    describe("error from generator", () => {
      createTestSets([1, 2, 3]).modes.forEach(({ mode, yielded }) => {
        test(mode, async () => {
          async function apply() {
            return yielded
              .flatMap(function* (n) {
                yield n;
                throw new Error("Test error");
                yield n + 1;
              })
              .toArray();
          }
          await expect(apply()).rejects.toThrow("Test error");
        });
      });
    });

    describe("error from async list", () => {
      createTestSets([1, 2, 3]).allAsyncModes.forEach(({ mode, yielded }) => {
        test(mode, async () => {
          async function apply() {
            return yielded
              .flatMap((n) => [n, Promise.reject("Test error"), n + 1])
              .toArray();
          }
          await expect(apply()).rejects.toThrow("Test error");
        });
      });
    });
  });

  // Stopping early closes every inner iterable still open, in every flow, as
  // the native flatMap does (#184).
  describe("stopping early closes the inner iterables", () => {
    function track() {
      const started: number[] = [];
      const closed: number[] = [];
      function* inner(x: number) {
        started.push(x);
        try {
          yield x;
          yield x;
        } finally {
          closed.push(x);
        }
      }
      // An iterable whose iterator isn't a generator but has return()
      function innerIterable(x: number): Iterable<number> {
        return {
          [Symbol.iterator]() {
            started.push(x);
            let i = 0;
            return {
              next: () => ({ value: x, done: i++ > 3 }),
              return: () => {
                closed.push(x);
                return { done: true, value: undefined };
              },
            };
          },
        };
      }
      async function expectAllClosed() {
        await vi.waitFor(() => {
          expect(closed.toSorted()).toStrictEqual(started.toSorted());
        });
        expect(closed).toContain(1);
      }
      return { inner, innerIterable, expectAllClosed };
    }
    const cases = {
      "find, inner generator": (yielded, { inner }) =>
        yielded.flatMap(inner).find(() => true),
      "take, inner generator": (yielded, { inner }) =>
        yielded.flatMap(inner).take(1).toArray(),
      "find, inner iterator with return()": (yielded, { innerIterable }) =>
        yielded.flatMap(innerIterable).find(() => true),
    } satisfies Record<
      string,
      (
        yielded: ReturnType<
          typeof createTestSets<number>
        >["modes"][number]["yielded"],
        inners: ReturnType<typeof track>,
      ) => unknown
    >;
    // The source is done before find stops, so the parallel flow is draining
    // the inner generator when it's aborted.
    describe("find, source done, slow inner generator", () => {
      createTestSets([1]).allAsyncModes.forEach(({ mode, yielded }) => {
        test(mode, async () => {
          const closed: number[] = [];
          const result = await yielded
            .flatMap(async function* (x) {
              try {
                yield x;
                await delay(0, 5);
                yield 2;
                await delay(0, 5);
                yield 3;
              } finally {
                closed.push(x);
              }
            })
            .find((n) => n === 2);
          expect(result).toBe(2);
          await vi.waitFor(() => expect(closed).toStrictEqual([1]));
        });
      });
    });
    Object.entries(cases).forEach(([name, run]) => {
      describe(name, () => {
        createTestSets([1, 2, 3]).modes.forEach(({ mode, yielded }) => {
          test(mode, async () => {
            const inners = track();
            await run(yielded, inners);
            await inners.expectAllClosed();
          });
        });
      });
    });
  });
});
