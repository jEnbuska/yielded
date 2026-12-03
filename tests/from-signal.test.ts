import { getEventListeners } from "node:events";
import { describe, expect, expectTypeOf, test } from "vitest";
import { Yielded } from "../src/index.ts";
import { createTestSets } from "./utils/createTestSets.ts";

const modes = createTestSets([]).modes.map(({ mode }) => mode);

/** The test set of `mode`, made with `Yielded.from(array, { signal })`. */
function create<T>(mode: string, array: T[], signal: AbortSignal) {
  return createTestSets(array, { signal }).modes.find(
    (set) => set.mode === mode,
  )!.yielded;
}

function abortedSignal() {
  const controller = new AbortController();
  controller.abort();
  return controller.signal;
}

const createAbortedSet = () =>
  modes.map((mode) => {
    let tapped = 0;
    return {
      mode,
      getTapped() {
        return tapped;
      },
      yielded: create(mode, [1, 2, 3, 4, 5], abortedSignal()).tap(() => {
        tapped++;
      }),
    };
  });

/** A source that records what was read from it and whether it was closed. */
function trackedSource(count: number) {
  const state = { read: [] as number[], closed: false };
  function* generator() {
    try {
      for (let i = 1; i <= count; i++) {
        state.read.push(i);
        yield i;
      }
    } finally {
      state.closed = true;
    }
  }
  async function* asyncGenerator() {
    yield* generator();
  }
  return { state, generator, asyncGenerator };
}

describe("Yielded.from(source, { signal })", () => {
  describe("abort during iteration", () => {
    modes.forEach((mode) => {
      test(mode, async () => {
        const controller = new AbortController();
        let tapped = 0;
        await create(mode, [1, 2, 3], controller.signal)
          .tap(() => {
            tapped++;
          })
          .forEach((_, i) => {
            if (i === 1) {
              controller.abort();
            }
          });
        expect(tapped).toBe(2);
      });
    });
  });

  // #159: with no operator after `from`, an abort during iteration used to be
  // ignored in the sync and async flows.
  describe("abort during iteration, with no operator after from", () => {
    test("sync", () => {
      const controller = new AbortController();
      const { state, generator } = trackedSource(5);
      const seen: number[] = [];
      Yielded.from(generator(), { signal: controller.signal }).forEach((x) => {
        seen.push(x);
        if (x === 2) controller.abort();
      });
      expect(seen).toEqual([1, 2]);
      expect(state.read).toEqual([1, 2]);
      expect(state.closed).toBe(true);
    });

    test("sync, from an array", () => {
      const controller = new AbortController();
      const seen: number[] = [];
      Yielded.from([1, 2, 3, 4, 5], { signal: controller.signal }).forEach(
        (x) => {
          seen.push(x);
          if (x === 2) controller.abort();
        },
      );
      expect(seen).toEqual([1, 2]);
    });

    test("sync, for...of", () => {
      const controller = new AbortController();
      const { state, generator } = trackedSource(5);
      const seen: number[] = [];
      for (const x of Yielded.from(generator(), {
        signal: controller.signal,
      })) {
        seen.push(x);
        if (x === 2) controller.abort();
      }
      expect(seen).toEqual([1, 2]);
      expect(state.closed).toBe(true);
    });

    test("async", async () => {
      const controller = new AbortController();
      const { state, asyncGenerator } = trackedSource(5);
      const seen: number[] = [];
      await Yielded.from(asyncGenerator(), {
        signal: controller.signal,
      }).forEach((x) => {
        seen.push(x);
        if (x === 2) controller.abort();
      });
      expect(seen).toEqual([1, 2]);
      expect(state.read).toEqual([1, 2]);
      expect(state.closed).toBe(true);
    });

    test("async, for await", async () => {
      const controller = new AbortController();
      const { state, asyncGenerator } = trackedSource(5);
      const seen: number[] = [];
      for await (const x of Yielded.from(asyncGenerator(), {
        signal: controller.signal,
      })) {
        seen.push(x);
        if (x === 2) controller.abort();
      }
      expect(seen).toEqual([1, 2]);
      expect(state.closed).toBe(true);
    });

    test("async, from a Promise", async () => {
      const controller = new AbortController();
      const seen: number[] = [];
      await Yielded.from(Promise.resolve([1, 2, 3, 4, 5]), {
        signal: controller.signal,
      }).forEach((x) => {
        seen.push(x);
        if (x === 2) controller.abort();
      });
      expect(seen).toEqual([1, 2]);
    });

    test("awaited", async () => {
      const controller = new AbortController();
      const { state, generator } = trackedSource(5);
      const seen: number[] = [];
      await Yielded.from(generator(), { signal: controller.signal })
        .awaited()
        .forEach((x) => {
          seen.push(x);
          if (x === 2) controller.abort();
        });
      expect(seen).toEqual([1, 2]);
      expect(state.closed).toBe(true);
    });

    test("parallel", async () => {
      const controller = new AbortController();
      const { state, generator } = trackedSource(5);
      const seen: number[] = [];
      await Yielded.from(generator(), { signal: controller.signal })
        .parallel(1)
        .forEach((x) => {
          seen.push(x);
          if (x === 2) controller.abort();
        });
      expect(seen).toEqual([1, 2]);
      expect(state.closed).toBe(true);
    });
  });

  // #173 (sync) and #254 (then awaited() or parallel(n)): an abort from a sync
  // callback upstream of the last operator used to make an abort listener
  // call return() on a generator that was still running. That threw an
  // uncaught 'Generator is already running' from the listener, and the
  // pipeline kept reading.
  describe("abort from a sync callback upstream of the last operator", () => {
    /**
     * Runs `run` and returns the error it threw and the errors thrown outside
     * it. Node reports an error thrown by an abort listener as an uncaught
     * exception on a later tick, so this waits for one macrotask before it
     * stops listening.
     */
    async function withUncaught(run: () => unknown) {
      const uncaught: unknown[] = [];
      const onUncaught = (error: unknown) => uncaught.push(error);
      process.on("uncaughtException", onUncaught);
      try {
        let error: unknown;
        try {
          await run();
        } catch (thrown) {
          error = thrown;
        }
        await new Promise((resolve) => setTimeout(resolve, 0));
        return { error, uncaught };
      } finally {
        process.off("uncaughtException", onUncaught);
      }
    }

    const tails = ["sync", "awaited", "parallel"] as const;

    function abortingPipeline(tail: (typeof tails)[number]) {
      const controller = new AbortController();
      const { state, generator } = trackedSource(4);
      const sync = Yielded.from(generator(), { signal: controller.signal })
        .map((x) => {
          if (x === 2) controller.abort();
          return x;
        })
        .filter(() => true);
      const yielded =
        tail === "sync"
          ? sync
          : tail === "awaited"
            ? sync.awaited()
            : sync.parallel(1);
      return { signal: controller.signal, state, yielded };
    }

    describe.each(tails)("%s", (tail) => {
      test("toArray throws the signal's reason", async () => {
        const { signal, state, yielded } = abortingPipeline(tail);
        const { error, uncaught } = await withUncaught(() => yielded.toArray());
        expect(uncaught).toEqual([]);
        expect(error).toBe(signal.reason);
        expect(state.read).toEqual([1, 2]);
        expect(state.closed).toBe(true);
      });

      // The sync flow can't be interrupted, so the item being processed
      // still arrives. The async flows reject as soon as the signal aborts.
      test("iterating throws the signal's reason", async () => {
        const { signal, state, yielded } = abortingPipeline(tail);
        const seen: number[] = [];
        const { error, uncaught } = await withUncaught(async () => {
          if (Symbol.asyncIterator in yielded) {
            for await (const x of yielded) seen.push(x);
          } else {
            for (const x of yielded) seen.push(x);
          }
        });
        expect(uncaught).toEqual([]);
        expect(error).toBe(signal.reason);
        expect(seen).toEqual(tail === "sync" ? [1, 2] : [1]);
        expect(state.read).toEqual([1, 2]);
        expect(state.closed).toBe(true);
      });
    });
  });

  describe("abort before iteration", () => {
    test("reads nothing from the source", async () => {
      const sync = trackedSource(3);
      expect(
        Yielded.from(sync.generator(), { signal: abortedSignal() }).toArray(),
      ).toEqual([]);
      expect(sync.state.read).toEqual([]);

      const async = trackedSource(3);
      expect(
        await Yielded.from(async.asyncGenerator(), {
          signal: abortedSignal(),
        }).toArray(),
      ).toEqual([]);
      expect(async.state.read).toEqual([]);

      const parallel = trackedSource(3);
      expect(
        await Yielded.from(parallel.generator(), { signal: abortedSignal() })
          .parallel(2)
          .toArray(),
      ).toEqual([]);
      expect(parallel.state.read).toEqual([]);
    });

    describe("reduce", () => {
      describe("without initial value", () => {
        createAbortedSet().forEach(({ yielded, mode, getTapped }) => {
          const apply = async () => {
            await yielded.reduce((acc, next) => acc + next);
          };
          test(mode, async () => {
            await expect(apply()).rejects.toThrowError(TypeError);
            expect(getTapped()).toBe(0);
          });
        });
      });

      describe("with initial value", () => {
        createAbortedSet().forEach(({ yielded, mode, getTapped }) => {
          test(mode, async () => {
            await (yielded.reduce as any)(
              (acc: any, next: any) => acc + next,
              0,
            );
            expect(getTapped()).toBe(0);
          });
        });
      });
    });

    describe("groupBy", () => {
      createAbortedSet().forEach(({ yielded, mode, getTapped }) =>
        test(mode, async () => {
          await (yielded.groupBy as any)((next: any) => `${next}`);
          expect(getTapped()).toBe(0);
        }),
      );
    });

    (["find", "some", "sumBy", "forEach"] as const).map((method) => {
      describe(method, () => {
        createAbortedSet().forEach(({ yielded, mode, getTapped }) =>
          test(mode, async () => {
            await (yielded[method] as any)((_: unknown) => _);
            expect(getTapped()).toBe(0);
          }),
        );
      });
    });

    (
      [
        "consume",
        "toArray",
        "toSorted",
        "toSet",
        "toReversed",
        "count",
      ] as const
    ).forEach((method) => {
      describe(method, () => {
        createAbortedSet().forEach(({ yielded, mode, getTapped }) =>
          test(mode, async () => {
            await yielded[method]();
            expect(getTapped()).toBe(0);
          }),
        );
      });
    });

    createAbortedSet().forEach(({ yielded, mode, getTapped }) => {
      test(`first ${mode} returns undefined without default`, async () => {
        expect(await yielded.first()).toBeUndefined();
        expect(getTapped()).toBe(0);
      });
    });

    createAbortedSet().forEach(({ yielded, mode, getTapped }) => {
      test(`last ${mode} returns undefined without default`, async () => {
        expect(await yielded.last()).toBeUndefined();
        expect(getTapped()).toBe(0);
      });
    });

    (["first", "last"] as const).forEach((method) => {
      createAbortedSet().forEach(({ yielded, mode, getTapped }) => {
        test(`${method} ${mode} should not throw with default`, async () => {
          async function apply() {
            return (yielded[method] as any)("-1");
          }
          expect(getTapped()).toBe(0);
          expect(await apply()).toBe("-1");
        });
      });
    });
  });

  // #176: the signal kept a listener for every pipeline that ever used it.
  describe("removes its abort listeners once the resolver settles", () => {
    const listeners = (signal: AbortSignal) =>
      getEventListeners(signal, "abort");

    test("the ticket's reproduction", async () => {
      const c = new AbortController();
      const signal = c.signal;
      for (let i = 0; i < 20; i++)
        Yielded.from([1, 2], { signal })
          .map((x) => x)
          .toArray();
      for (let i = 0; i < 5; i++)
        await Yielded.from([1, 2], { signal }).awaited().toArray();
      for (let i = 0; i < 5; i++)
        await Yielded.from([1, 2], { signal }).parallel(2).toArray();
      expect(listeners(signal)).toHaveLength(0);
    });

    test("building a pipeline adds no listener", () => {
      const { signal } = new AbortController();
      Yielded.from([1, 2], { signal })
        .map((x) => x)
        .awaited()
        .parallel(2)
        .map((x) => x);
      expect(listeners(signal)).toHaveLength(0);
    });

    describe.each(modes)("%s", (mode) => {
      test("toArray", async () => {
        const { signal } = new AbortController();
        await create(mode, [1, 2, 3], signal).toArray();
        expect(listeners(signal)).toHaveLength(0);
      });

      test("first", async () => {
        const { signal } = new AbortController();
        await create(mode, [1, 2, 3], signal).first();
        expect(listeners(signal)).toHaveLength(0);
      });

      // Breaking out of a parallel pipeline's loop doesn't stop its
      // resolver yet (#175), so only the full iteration is tested there.
      test.each(mode.includes("parallel") ? [false] : [false, true])(
        "iterating, breaking out: %s",
        async (breakOut) => {
          const { signal } = new AbortController();
          const yielded = create(mode, [1, 2, 3], signal);
          if (Symbol.asyncIterator in yielded) {
            for await (const _ of yielded) if (breakOut) break;
          } else {
            for (const _ of yielded) if (breakOut) break;
          }
          expect(listeners(signal)).toHaveLength(0);
        },
      );
    });

    test("after an abort", async () => {
      const controller = new AbortController();
      const { signal } = controller;
      await Yielded.from([1, 2, 3], { signal })
        .parallel(2)
        .forEach(() => controller.abort());
      expect(listeners(signal)).toHaveLength(0);
    });

    test("after an error", async () => {
      const { signal } = new AbortController();
      const fail = () => {
        throw new Error("boom");
      };
      expect(() => Yielded.from([1], { signal }).map(fail).toArray()).toThrow(
        "boom",
      );
      await expect(
        Yielded.from([1], { signal }).awaited().map(fail).toArray(),
      ).rejects.toThrow("boom");
      await expect(
        Yielded.from([1], { signal }).parallel(2).map(fail).toArray(),
      ).rejects.toThrow("boom");
      expect(listeners(signal)).toHaveLength(0);
    });

    test("parallel, then awaited", async () => {
      const { signal } = new AbortController();
      await Yielded.from([1, 2, 3], { signal }).parallel(2).awaited().first();
      await Yielded.from([1, 2, 3], { signal }).parallel(2).awaited().toArray();
      expect(listeners(signal)).toHaveLength(0);
    });
  });

  test("types", () => {
    const { signal } = new AbortController();
    expectTypeOf(Yielded.from([1], { signal }).toArray()).toEqualTypeOf<
      number[]
    >();
    expectTypeOf(
      Yielded.from(Promise.resolve([1]), { signal }).toArray(),
    ).toEqualTypeOf<Promise<number[]>>();
    expectTypeOf(
      Yielded.from(
        (async function* () {
          yield 1;
        })(),
        { signal },
      ).toArray(),
    ).toEqualTypeOf<Promise<number[]>>();
    expectTypeOf(Yielded.from([1], {}).toArray()).toEqualTypeOf<number[]>();

    // withSignal is gone from every flow.
    expectTypeOf(Yielded.from([1])).not.toHaveProperty("withSignal");
    expectTypeOf(Yielded.from([1]).awaited()).not.toHaveProperty("withSignal");
    expectTypeOf(Yielded.from([1]).parallel(2)).not.toHaveProperty(
      "withSignal",
    );
    expect("withSignal" in Yielded.from([1])).toBe(false);
  });
});
