import { getEventListeners } from "node:events";
import { describe, expect, expectTypeOf, test, vi } from "vitest";
import { Yielded } from "../src/index.ts";
import { createTestSets } from "./utils/createTestSets.ts";

const modes = createTestSets([]).modes.map(({ mode }) => mode);

/** The test set of `mode`, made with `Yielded.from(array, { signal })`. */
function create<T>(mode: string, array: T[], signal: AbortSignal) {
  return createTestSets(array, { signal }).modes.find(
    (set) => set.mode === mode,
  )!.yielded;
}

/** What `abortedSignal()` and the tests' `abort(abortReason)` abort with. */
const abortReason = new Error("aborted by the test");

function abortedSignal() {
  const controller = new AbortController();
  controller.abort(abortReason);
  return controller.signal;
}

/** Runs `run` and returns what it threw or rejected with. */
async function errorOf(run: () => unknown): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error("expected it to throw");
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
        const error = await errorOf(() =>
          create(mode, [1, 2, 3], controller.signal)
            .tap(() => {
              tapped++;
            })
            .forEach((_, i) => {
              if (i === 1) controller.abort(abortReason);
            }),
        );
        expect(error).toBe(abortReason);
        expect(tapped).toBe(2);
      });
    });
  });

  // #159: with no operator after `from`, an abort during iteration used to be
  // ignored in the sync and async flows.
  describe("abort during iteration, with no operator after from", () => {
    let controller = new AbortController();
    const signal = () => {
      controller = new AbortController();
      return controller.signal;
    };

    /** Aborts on item 2, and returns what was seen and what was thrown. */
    async function abortOnTwo(
      resolve: (onNext: (x: number) => void) => unknown,
    ) {
      const seen: number[] = [];
      const error = await errorOf(() =>
        resolve((x) => {
          seen.push(x);
          if (x === 2) controller.abort(abortReason);
        }),
      );
      return { seen, error };
    }

    test("sync", async () => {
      const { state, generator } = trackedSource(5);
      const source = Yielded.from(generator(), { signal: signal() });
      const { seen, error } = await abortOnTwo((f) => source.forEach(f));
      expect(error).toBe(abortReason);
      expect(seen).toEqual([1, 2]);
      expect(state.read).toEqual([1, 2]);
      expect(state.closed).toBe(true);
    });

    test("sync, from an array", async () => {
      const source = Yielded.from([1, 2, 3, 4, 5], { signal: signal() });
      const { seen, error } = await abortOnTwo((f) => source.forEach(f));
      expect(error).toBe(abortReason);
      expect(seen).toEqual([1, 2]);
    });

    test("sync, for...of", async () => {
      const { state, generator } = trackedSource(5);
      const source = Yielded.from(generator(), { signal: signal() });
      const { seen, error } = await abortOnTwo((f) => {
        for (const x of source) f(x);
      });
      expect(error).toBe(abortReason);
      expect(seen).toEqual([1, 2]);
      expect(state.closed).toBe(true);
    });

    test("async", async () => {
      const { state, asyncGenerator } = trackedSource(5);
      const source = Yielded.from(asyncGenerator(), { signal: signal() });
      const { seen, error } = await abortOnTwo((f) => source.forEach(f));
      expect(error).toBe(abortReason);
      expect(seen).toEqual([1, 2]);
      expect(state.read).toEqual([1, 2]);
      expect(state.closed).toBe(true);
    });

    test("async, for await", async () => {
      const { state, asyncGenerator } = trackedSource(5);
      const source = Yielded.from(asyncGenerator(), { signal: signal() });
      const { seen, error } = await abortOnTwo(async (f) => {
        for await (const x of source) f(x);
      });
      expect(error).toBe(abortReason);
      expect(seen).toEqual([1, 2]);
      expect(state.closed).toBe(true);
    });

    test("async, from a Promise", async () => {
      const source = Yielded.from(Promise.resolve([1, 2, 3, 4, 5]), {
        signal: signal(),
      });
      const { seen, error } = await abortOnTwo((f) => source.forEach(f));
      expect(error).toBe(abortReason);
      expect(seen).toEqual([1, 2]);
    });

    test("awaited", async () => {
      const { state, generator } = trackedSource(5);
      const source = Yielded.from(generator(), { signal: signal() }).awaited();
      const { seen, error } = await abortOnTwo((f) => source.forEach(f));
      expect(error).toBe(abortReason);
      expect(seen).toEqual([1, 2]);
      expect(state.closed).toBe(true);
    });

    test("parallel", async () => {
      const { state, generator } = trackedSource(5);
      const source = Yielded.from(generator(), { signal: signal() }).parallel(
        1,
      );
      const { seen, error } = await abortOnTwo((f) => source.forEach(f));
      expect(error).toBe(abortReason);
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

      // No flow hands the loop the item whose callback aborted: the
      // resolver checks the signal after every read.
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
        expect(seen).toEqual([1]);
        expect(state.read).toEqual([1, 2]);
        expect(state.closed).toBe(true);
      });
    });
  });

  describe("abort before iteration", () => {
    test("reads nothing from the source", async () => {
      const sync = trackedSource(3);
      expect(
        await errorOf(() =>
          Yielded.from(sync.generator(), { signal: abortedSignal() }).toArray(),
        ),
      ).toBe(abortReason);
      expect(sync.state.read).toEqual([]);

      const async = trackedSource(3);
      expect(
        await errorOf(() =>
          Yielded.from(async.asyncGenerator(), {
            signal: abortedSignal(),
          }).toArray(),
        ),
      ).toBe(abortReason);
      expect(async.state.read).toEqual([]);

      const parallel = trackedSource(3);
      expect(
        await errorOf(() =>
          Yielded.from(parallel.generator(), { signal: abortedSignal() })
            .parallel(2)
            .toArray(),
        ),
      ).toBe(abortReason);
      expect(parallel.state.read).toEqual([]);
    });

    describe("iterating", () => {
      createAbortedSet().forEach(({ yielded, mode, getTapped }) =>
        test(mode, async () => {
          const error = await errorOf(async () => {
            if (Symbol.asyncIterator in yielded) {
              for await (const _ of yielded);
            } else {
              for (const _ of yielded);
            }
          });
          expect(error).toBe(abortReason);
          expect(getTapped()).toBe(0);
        }),
      );
    });

    const resolverCalls: Array<[string, (yielded: any) => unknown]> = [
      ["reduce", (y) => y.reduce((acc: number, next: number) => acc + next)],
      [
        "reduce with an initial value",
        (y) => y.reduce((acc: number, next: number) => acc + next, 0),
      ],
      ["groupBy", (y) => y.groupBy((next: number) => `${next}`)],
      ...(
        ["find", "some", "every", "sumBy", "minBy", "maxBy", "forEach"] as const
      ).map((method): [string, (yielded: any) => unknown] => [
        method,
        (y) => y[method]((next: number) => next),
      ]),
      ...(
        [
          "consume",
          "toArray",
          "toSorted",
          "toSet",
          "toReversed",
          "count",
          "first",
          "last",
        ] as const
      ).map((method): [string, (yielded: any) => unknown] => [
        method,
        (y) => y[method](),
      ]),
      ["first with a default", (y) => y.first(-1)],
      ["last with a default", (y) => y.last(-1)],
    ];

    describe.each(resolverCalls)("%s", (_, call) => {
      createAbortedSet().forEach(({ yielded, mode, getTapped }) =>
        test(mode, async () => {
          expect(await errorOf(() => call(yielded))).toBe(abortReason);
          expect(getTapped()).toBe(0);
        }),
      );
    });
  });

  // #176: the signal kept a listener for every pipeline that ever used it.
  describe("next(), called by hand on an async pipeline", () => {
    test("rejects with the reason as soon as the signal aborts, and closes the source", async () => {
      const controller = new AbortController();
      const state = { closed: false };
      async function* slow() {
        try {
          await new Promise((resolve) => setTimeout(resolve, 50));
          yield 1;
        } finally {
          state.closed = true;
        }
      }
      const yielded = Yielded.from(slow(), { signal: controller.signal });
      const pending = yielded.next();
      setTimeout(() => controller.abort(abortReason), 1);
      const started = Date.now();
      expect(await errorOf(() => pending)).toBe(abortReason);
      expect(Date.now() - started).toBeLessThan(40);
      await vi.waitFor(() => expect(state.closed).toBe(true));
    });

    test("rejects with the reason when the signal is already aborted", async () => {
      const { state, asyncGenerator } = trackedSource(3);
      const yielded = Yielded.from(asyncGenerator(), {
        signal: abortedSignal(),
      });
      expect(await errorOf(() => yielded.next())).toBe(abortReason);
      expect(state.read).toStrictEqual([]);
    });

    test("removes its abort listener once it settles", async () => {
      const { signal } = new AbortController();
      const yielded = Yielded.from([1, 2], { signal }).awaited();
      expect(await yielded.next()).toStrictEqual({ done: false, value: 1 });
      expect(getEventListeners(signal, "abort")).toHaveLength(0);
    });
  });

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
      await errorOf(() =>
        Yielded.from([1, 2, 3], { signal })
          .parallel(2)
          .forEach(() => controller.abort()),
      );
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
