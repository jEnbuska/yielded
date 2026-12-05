import { getEventListeners } from "node:events";
import { describe, expect, expectTypeOf, test, vi } from "vitest";
import { Yielded } from "../src/index.ts";
import { createTestSets } from "./utils/createTestSets.ts";

const modes = createTestSets([]).allAsyncModes.map(({ mode }) => mode);

/**
 * The async or parallel test set of `mode`, with `signal` given to its first
 * `awaited()` or `parallel()`.
 */
function create<T>(mode: string, array: T[], signal: AbortSignal) {
  return createTestSets(array, { signal }).allAsyncModes.find(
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

describe("the pipeline's signal", () => {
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
  describe("abort during iteration, with no operator after from, awaited() or parallel()", () => {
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
      const source = Yielded.from(generator()).awaited({ signal: signal() });
      const { seen, error } = await abortOnTwo((f) => source.forEach(f));
      expect(error).toBe(abortReason);
      expect(seen).toEqual([1, 2]);
      expect(state.closed).toBe(true);
    });

    test("parallel", async () => {
      const { state, generator } = trackedSource(5);
      const source = Yielded.from(generator()).parallel(1, {
        signal: signal(),
      });
      const { seen, error } = await abortOnTwo((f) => source.forEach(f));
      expect(error).toBe(abortReason);
      expect(seen).toEqual([1, 2]);
      expect(state.closed).toBe(true);
    });
  });

  // #254: an abort from a sync callback before awaited() or parallel(n) used
  // to make an abort listener call return() on a generator that was still
  // running. That threw an uncaught 'Generator is already running' from the
  // listener, and the pipeline kept reading. The signal is now given to
  // awaited() or parallel(), after the sync steps it stops.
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

    const tails = ["awaited", "parallel"] as const;

    function abortingPipeline(tail: (typeof tails)[number]) {
      const controller = new AbortController();
      const { signal } = controller;
      const { state, generator } = trackedSource(4);
      const sync = Yielded.from(generator())
        .map((x) => {
          if (x === 2) controller.abort();
          return x;
        })
        .filter(() => true);
      const yielded =
        tail === "awaited"
          ? sync.awaited({ signal })
          : sync.parallel(1, { signal });
      return { signal, state, yielded };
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
          for await (const x of yielded) seen.push(x);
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
          Yielded.from(sync.generator())
            .awaited({ signal: abortedSignal() })
            .toArray(),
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
          Yielded.from(parallel.generator())
            .parallel(2, { signal: abortedSignal() })
            .toArray(),
        ),
      ).toBe(abortReason);
      expect(parallel.state.read).toEqual([]);
    });

    describe("iterating", () => {
      createAbortedSet().forEach(({ yielded, mode, getTapped }) =>
        test(mode, async () => {
          const error = await errorOf(async () => {
            for await (const _ of yielded);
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
          "toSortedIncrementally",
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

    test("leaves the one abort listener its signal shares", async () => {
      const { signal } = new AbortController();
      const yielded = Yielded.from([1, 2]).awaited({ signal });
      expect(await yielded.next()).toStrictEqual({ done: false, value: 1 });
      expect(getEventListeners(signal, "abort")).toHaveLength(1);
    });
  });

  describe("gives a signal one abort listener, however many runs use it", () => {
    const listeners = (signal: AbortSignal) =>
      getEventListeners(signal, "abort");

    test("the ticket's reproduction", async () => {
      const c = new AbortController();
      const signal = c.signal;
      for (let i = 0; i < 20; i++)
        await Yielded.from(Promise.resolve([1, 2]), { signal })
          .map((x) => x)
          .toArray();
      for (let i = 0; i < 5; i++)
        await Yielded.from([1, 2]).awaited({ signal }).toArray();
      for (let i = 0; i < 5; i++)
        await Yielded.from([1, 2]).parallel(2, { signal }).toArray();
      expect(listeners(signal)).toHaveLength(1);
    });

    test("its abort stops every run in progress with it", async () => {
      const controller = new AbortController();
      const { signal } = controller;
      let started = 0;
      const hang = () => {
        started++;
        return new Promise<never>(() => {});
      };
      const runs = [
        Yielded.from([1]).awaited({ signal }).map(hang).toArray(),
        Yielded.from([1]).parallel(2, { signal }).map(hang).toArray(),
        Yielded.from(Promise.resolve([1]), { signal })
          .map(hang)
          .first(),
      ];
      await vi.waitFor(() => expect(started).toBe(3));
      expect(listeners(signal)).toHaveLength(1);
      controller.abort(abortReason);
      for (const run of runs) await expect(run).rejects.toBe(abortReason);
      expect(listeners(signal)).toHaveLength(0);
    });

    test("building a pipeline adds no listener", () => {
      const { signal } = new AbortController();
      Yielded.from([1, 2])
        .map((x) => x)
        .awaited({ signal })
        .parallel(2)
        .map((x) => x);
      expect(listeners(signal)).toHaveLength(0);
    });

    describe.each(modes)("%s", (mode) => {
      test("toArray", async () => {
        const { signal } = new AbortController();
        await create(mode, [1, 2, 3], signal).toArray();
        expect(listeners(signal)).toHaveLength(1);
      });

      test("first", async () => {
        const { signal } = new AbortController();
        await create(mode, [1, 2, 3], signal).first();
        expect(listeners(signal)).toHaveLength(1);
      });

      // Breaking out of a parallel pipeline's loop doesn't stop its
      // resolver yet (#175), so only the full iteration is tested there.
      test.each(mode.includes("parallel") ? [false] : [false, true])(
        "iterating, breaking out: %s",
        async (breakOut) => {
          const { signal } = new AbortController();
          const yielded = create(mode, [1, 2, 3], signal);
          for await (const _ of yielded) if (breakOut) break;
          expect(listeners(signal)).toHaveLength(1);
        },
      );
    });

    test("after an abort", async () => {
      const controller = new AbortController();
      const { signal } = controller;
      await errorOf(() =>
        Yielded.from([1, 2, 3])
          .parallel(2, { signal })
          .forEach(() => controller.abort()),
      );
      expect(listeners(signal)).toHaveLength(0);
    });

    test("after an error", async () => {
      const { signal } = new AbortController();
      const fail = () => {
        throw new Error("boom");
      };
      await expect(
        Yielded.from(Promise.resolve([1]), { signal })
          .map(fail)
          .toArray(),
      ).rejects.toThrow("boom");
      await expect(
        Yielded.from([1]).awaited({ signal }).map(fail).toArray(),
      ).rejects.toThrow("boom");
      await expect(
        Yielded.from([1]).parallel(2, { signal }).map(fail).toArray(),
      ).rejects.toThrow("boom");
      expect(listeners(signal)).toHaveLength(1);
    });

    test("parallel, then awaited", async () => {
      const { signal } = new AbortController();
      await Yielded.from([1, 2, 3]).parallel(2, { signal }).awaited().first();
      await Yielded.from([1, 2, 3]).parallel(2, { signal }).awaited().toArray();
      expect(listeners(signal)).toHaveLength(1);
    });
  });

  describe("a signal given after the first steps", () => {
    test("awaited() stops the sync steps and the source before it", async () => {
      const controller = new AbortController();
      const { state, generator } = trackedSource(5);
      const seen: number[] = [];
      const error = await errorOf(() =>
        Yielded.from(generator())
          .map((x) => x * 10)
          .awaited({ signal: controller.signal })
          .forEach((x) => {
            seen.push(x);
            if (x === 20) controller.abort(abortReason);
          }),
      );
      expect(error).toBe(abortReason);
      expect(seen).toEqual([10, 20]);
      expect(state.read).toEqual([1, 2]);
      expect(state.closed).toBe(true);
    });

    test("a later parallel() stops the steps before an earlier awaited()", async () => {
      const controller = new AbortController();
      const { state, asyncGenerator } = trackedSource(5);
      const error = await errorOf(() =>
        Yielded.from(asyncGenerator())
          .map((x) => x)
          .parallel(1)
          .map((x) => x)
          .awaited()
          .parallel(2, { signal: controller.signal })
          .forEach((x) => {
            if (x === 2) controller.abort(abortReason);
          }),
      );
      expect(error).toBe(abortReason);
      expect(state.read).not.toContain(5);
      await vi.waitFor(() => expect(state.closed).toBe(true));
    });
  });

  describe("a sync source takes no signal", () => {
    test("Yielded.from throws a TypeError", () => {
      const { signal } = new AbortController();
      const { state, generator } = trackedSource(3);
      expect(() =>
        // @ts-expect-error: the sync overload takes no options
        Yielded.from(generator(), { signal }),
      ).toThrow(
        new TypeError(
          "Yielded.from: a sync source takes no signal. Give it to awaited({ signal }) or parallel(count, { signal }) instead",
        ),
      );
      expect(state.read).toEqual([]);
      // @ts-expect-error: the sync overload takes no options
      expect(() => Yielded.from([1], { signal })).toThrow(TypeError);
    });

    test("{ signal: undefined } gives no signal", () => {
      // @ts-expect-error: the sync overload takes no options
      expect(Yielded.from([1, 2], { signal: undefined }).toArray()).toEqual([
        1, 2,
      ]);
    });
  });

  describe("one signal per pipeline", () => {
    const message = (method: string) =>
      new TypeError(
        `${method}: the pipeline already has a signal. Give a pipeline one signal only, to Yielded.from for an async source, or to one awaited() or parallel()`,
      );
    const async = () =>
      (async function* () {
        yield 1;
      })();

    const combinations: Array<
      [string, string, (first: AbortSignal, second: AbortSignal) => unknown]
    > = [
      [
        "from, then parallel()",
        "parallel",
        (first, second) =>
          Yielded.from(async(), { signal: first }).parallel(2, {
            signal: second,
          }),
      ],
      [
        "from, then awaited() after parallel()",
        "awaited",
        (first, second) =>
          Yielded.from(async(), { signal: first })
            .parallel(2)
            .awaited({ signal: second }),
      ],
      [
        "awaited(), then parallel()",
        "parallel",
        (first, second) =>
          Yielded.from([1])
            .awaited({ signal: first })
            .map((x) => x)
            .parallel(2, { signal: second }),
      ],
      [
        "parallel(), then parallel()",
        "parallel",
        (first, second) =>
          Yielded.from([1])
            .parallel(2, { signal: first })
            .parallel(3, { signal: second }),
      ],
      [
        "parallel(), then awaited()",
        "awaited",
        (first, second) =>
          Yielded.from([1])
            .parallel(2, { signal: first })
            .awaited({ signal: second }),
      ],
      [
        "parallel(), then an awaited() and a parallel() without one",
        "parallel",
        (first, second) =>
          Yielded.from([1])
            .parallel(2, { signal: first })
            .awaited()
            .parallel(2, { signal: second }),
      ],
    ];

    describe.each(combinations)("%s", (_, method, build) => {
      test("a second signal throws a TypeError when it's given", () => {
        const first = new AbortController().signal;
        const second = new AbortController().signal;
        expect(() => build(first, second)).toThrow(message(method));
      });

      test("the same signal twice throws too", () => {
        const { signal } = new AbortController();
        expect(() => build(signal, signal)).toThrow(message(method));
      });

      test("{ signal: undefined } after a signal doesn't throw", () => {
        const { signal } = new AbortController();
        expect(() =>
          build(signal, undefined as unknown as AbortSignal),
        ).not.toThrow();
      });
    });

    test("an invalid count throws its RangeError without giving the signal", async () => {
      const controller = new AbortController();
      const yielded = Yielded.from([1, 2]);
      expect(() => yielded.parallel(0, { signal: controller.signal })).toThrow(
        RangeError,
      );
      const parallel = yielded.parallel(2, { signal: controller.signal });
      controller.abort(abortReason);
      expect(await errorOf(() => parallel.toArray())).toBe(abortReason);
    });
  });

  // #271: parallel(n) asks an async generator for up to n items at once, and
  // the generator runs those reads one after another. The reads asked for
  // before the abort used to run after it, and the generator closed only
  // after them.
  describe("parallel(n) after an async generator: no read starts after the abort", () => {
    const placements: Array<
      [
        string,
        (
          source: AsyncGenerator<number>,
          signal: AbortSignal,
        ) => Promise<number[]>,
      ]
    > = [
      [
        "the signal given to parallel()",
        (source, signal) =>
          Yielded.from(source).parallel(3, { signal }).toArray(),
      ],
      [
        "the signal given to from",
        (source, signal) =>
          Yielded.from(source, { signal }).parallel(3).toArray(),
      ],
    ];

    test.each(placements)("%s", async (_, run) => {
      const controller = new AbortController();
      const reads: string[] = [];
      let readsAtAbort: string[] = [];
      async function* source() {
        try {
          for (let i = 1; i <= 10; i++) {
            reads.push(`read ${i}`);
            await new Promise((resolve) => setTimeout(resolve, 30));
            yield i;
          }
        } finally {
          reads.push("finally");
        }
      }
      const result = run(source(), controller.signal);
      setTimeout(() => {
        readsAtAbort = [...reads];
        controller.abort(abortReason);
      }, 45);
      expect(await errorOf(() => result)).toBe(abortReason);
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(reads).toStrictEqual([...readsAtAbort, "finally"]);
    });

    // Every async source is read one item at a time, as the async flow reads:
    // parallel(n) doesn't change the steps before it, the source included.
    test("a custom async iterator is read one item at a time", async () => {
      let inFlight = 0;
      let mostInFlight = 0;
      let index = 0;
      const iterator: AsyncIterator<number> = {
        async next() {
          const value = ++index;
          inFlight++;
          mostInFlight = Math.max(mostInFlight, inFlight);
          await new Promise((resolve) => setTimeout(resolve, 10));
          inFlight--;
          return value > 6 ? { done: true, value: undefined } : { value };
        },
      };
      const { signal } = new AbortController();
      const result = await Yielded.from({
        [Symbol.asyncIterator]: () => iterator,
      })
        .parallel(3, { signal })
        .toArray();
      expect(result.toSorted((a, b) => a - b)).toStrictEqual([
        1, 2, 3, 4, 5, 6,
      ]);
      expect(mostInFlight).toBe(1);
    });
  });

  test("types", () => {
    const { signal } = new AbortController();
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

    // A sync source takes no options, not even empty ones. With a signal, it
    // throws at runtime too.
    expect(() =>
      // @ts-expect-error
      Yielded.from([1], { signal }),
    ).toThrow(TypeError);
    // @ts-expect-error
    Yielded.from([1], {});

    // awaited() and parallel() take them, in every flow that has them.
    expectTypeOf(Yielded.from([1]).awaited({ signal }).toArray()).toEqualTypeOf<
      Promise<number[]>
    >();
    expectTypeOf(
      Yielded.from([1]).parallel(2, { signal }).toArray(),
    ).toEqualTypeOf<Promise<number[]>>();
    expectTypeOf(
      Yielded.from([1]).awaited().parallel(2, { signal }).toArray(),
    ).toEqualTypeOf<Promise<number[]>>();
    expectTypeOf(
      Yielded.from([1]).parallel(2).parallel(3, { signal }).toArray(),
    ).toEqualTypeOf<Promise<number[]>>();
    expectTypeOf(
      Yielded.from([1]).parallel(2).awaited({ signal }).toArray(),
    ).toEqualTypeOf<Promise<number[]>>();
    expectTypeOf(Yielded.from([1]).awaited({}).toArray()).toEqualTypeOf<
      Promise<number[]>
    >();
    expectTypeOf(Yielded.from([1]).parallel(2).toArray()).toEqualTypeOf<
      Promise<number[]>
    >();

    // withSignal is gone from every flow.
    expectTypeOf(Yielded.from([1])).not.toHaveProperty("withSignal");
    expectTypeOf(Yielded.from([1]).awaited()).not.toHaveProperty("withSignal");
    expectTypeOf(Yielded.from([1]).parallel(2)).not.toHaveProperty(
      "withSignal",
    );
    expect("withSignal" in Yielded.from([1])).toBe(false);
  });
});
