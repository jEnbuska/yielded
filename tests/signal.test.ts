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
      const source = Yielded.from(generator(), { signal: signal() }).awaited();
      const { seen, error } = await abortOnTwo((f) => source.forEach(f));
      expect(error).toBe(abortReason);
      expect(seen).toEqual([1, 2]);
      expect(state.closed).toBe(true);
    });

    test("parallel", async () => {
      const { state, generator } = trackedSource(5);
      const source = Yielded.from(generator(), {
        signal: signal(),
      }).parallel(1);
      const { seen, error } = await abortOnTwo((f) => source.forEach(f));
      expect(error).toBe(abortReason);
      expect(seen).toEqual([1, 2]);
      expect(state.closed).toBe(true);
    });
  });

  // #254: an abort from a sync callback before awaited() or parallel(n) used
  // to make an abort listener call return() on a generator that was still
  // running. That threw an uncaught 'Generator is already running' from the
  // listener, and the pipeline kept reading.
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
      const sync = Yielded.from(generator(), { signal })
        .map((x) => {
          if (x === 2) controller.abort();
          return x;
        })
        .filter(() => true);
      const yielded = tail === "awaited" ? sync.awaited() : sync.parallel(1);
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
          Yielded.from(sync.generator(), { signal: abortedSignal() })
            .awaited()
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
            for await (const _ of yielded);
          });
          expect(error).toBe(abortReason);
          expect(getTapped()).toBe(0);
        }),
      );
    });

    // reduce isn't in the parallel flow: there it runs after awaited().
    const withReduce = (y: any) => (y.awaited ? y.awaited() : y);
    const resolverCalls: Array<[string, (yielded: any) => unknown]> = [
      [
        "reduce",
        (y) => withReduce(y).reduce((acc: number, next: number) => acc + next),
      ],
      [
        "reduce with an initial value",
        (y) =>
          withReduce(y).reduce((acc: number, next: number) => acc + next, 0),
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
      ["toLast", (y) => y.toLast(2)],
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

    test("removes its abort listener once it's done", async () => {
      const { signal } = new AbortController();
      const yielded = Yielded.from([1], { signal }).awaited();
      expect(await yielded.next()).toStrictEqual({ done: false, value: 1 });
      expect((await yielded.next()).done).toBe(true);
      expect(getEventListeners(signal, "abort")).toHaveLength(0);
    });

    test("removes its abort listener once it fails", async () => {
      const { signal } = new AbortController();
      const yielded = Yielded.from([1], { signal })
        .awaited()
        .map(() => {
          throw new Error("broke");
        });
      expect(await errorOf(() => yielded.next())).toStrictEqual(
        new Error("broke"),
      );
      expect(getEventListeners(signal, "abort")).toHaveLength(0);
    });

    test("removes its abort listener once it's returned or disposed", async () => {
      const { signal } = new AbortController();
      const returned = Yielded.from([1, 2], { signal }).awaited();
      await returned.next();
      await returned.return();
      const disposed = Yielded.from([1, 2], { signal }).awaited();
      await disposed.next();
      await disposed[Symbol.asyncDispose]();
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
        await Yielded.from(Promise.resolve([1, 2]), { signal })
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
          for await (const _ of yielded) if (breakOut) break;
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
      await expect(
        Yielded.from(Promise.resolve([1]), { signal })
          .map(fail)
          .toArray(),
      ).rejects.toThrow("boom");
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

  describe("the signal from Yielded.from covers the steps after awaited() and parallel()", () => {
    test("an abort after awaited() stops the sync steps and the source before it", async () => {
      const controller = new AbortController();
      const { state, generator } = trackedSource(5);
      const seen: number[] = [];
      const error = await errorOf(() =>
        Yielded.from(generator(), { signal: controller.signal })
          .map((x) => x * 10)
          .awaited()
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

    test("an abort after awaited() stops a sync step that yields several items per read", async () => {
      const controller = new AbortController();
      const mapped: number[] = [];
      const error = await errorOf(() =>
        Yielded.from([1, 2], { signal: controller.signal })
          .flatMap((x) => [x * 10, x * 10 + 1, x * 10 + 2])
          .map((x) => {
            mapped.push(x);
            return x;
          })
          .awaited()
          .forEach((x) => {
            if (x === 11) controller.abort(abortReason);
          }),
      );
      expect(error).toBe(abortReason);
      expect(mapped).toEqual([10, 11]);
    });

    test("an abort after a later parallel() stops the steps before an earlier awaited()", async () => {
      const controller = new AbortController();
      const { state, asyncGenerator } = trackedSource(5);
      const error = await errorOf(() =>
        Yielded.from(asyncGenerator(), { signal: controller.signal })
          .map((x) => x)
          .parallel(1)
          .map((x) => x)
          .awaited()
          .parallel(2)
          .forEach((x) => {
            if (x === 2) controller.abort(abortReason);
          }),
      );
      expect(error).toBe(abortReason);
      expect(state.read).not.toContain(5);
      await vi.waitFor(() => expect(state.closed).toBe(true));
    });
  });

  describe("a sync source", () => {
    test("{ signal: undefined } gives no signal", () => {
      expect(Yielded.from([1, 2], { signal: undefined }).toArray()).toEqual([
        1, 2,
      ]);
    });

    test("the resolver throws the reason when the signal has already aborted", () => {
      const controller = new AbortController();
      controller.abort(abortReason);
      const read = vi.fn<(n: number) => void>();
      const pipeline = Yielded.from([1, 2], { signal: controller.signal }).tap(
        read,
      );
      expect(() => pipeline.toArray()).toThrow(abortReason);
      expect(read).not.toHaveBeenCalled();
    });

    test("the resolver throws the reason once it's done, and the source reads nothing after the abort", () => {
      const controller = new AbortController();
      const seen: number[] = [];
      const pipeline = Yielded.from([1, 2, 3, 4], {
        signal: controller.signal,
      }).map((n) => {
        seen.push(n);
        if (n === 2) controller.abort(abortReason);
        return n;
      });
      expect(() => pipeline.toArray()).toThrow(abortReason);
      expect(seen).toStrictEqual([1, 2]);
    });

    test("a resolver that stops early throws the reason too", () => {
      const controller = new AbortController();
      const pipeline = Yielded.from([1, 2], {
        signal: controller.signal,
      }).map((n) => {
        controller.abort(abortReason);
        return n;
      });
      expect(() => pipeline.first()).toThrow(abortReason);
    });

    test("for...of throws the reason once the signal aborts", () => {
      const controller = new AbortController();
      const seen: number[] = [];
      expect(() => {
        for (const n of Yielded.from([1, 2, 3], {
          signal: controller.signal,
        })) {
          seen.push(n);
          if (n === 2) controller.abort(abortReason);
        }
      }).toThrow(abortReason);
      expect(seen).toStrictEqual([1, 2]);
    });

    // #383: next() returned { done: true } after the abort.
    test("next() throws the reason when the signal has already aborted", () => {
      const { state, generator } = trackedSource(3);
      const pipeline = Yielded.from(generator(), { signal: abortedSignal() });
      expect(() => pipeline.next()).toThrow(abortReason);
      expect(state.read).toStrictEqual([]);
    });

    test("next() throws the reason once the signal aborts between two calls, and closes the source", () => {
      const controller = new AbortController();
      const { state, generator } = trackedSource(3);
      const pipeline = Yielded.from(generator(), { signal: controller.signal });
      expect(pipeline.next()).toStrictEqual({ done: false, value: 1 });
      controller.abort(abortReason);
      expect(() => pipeline.next()).toThrow(abortReason);
      expect(state.read).toStrictEqual([1]);
      expect(state.closed).toBe(true);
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
      const result = await Yielded.from(
        {
          [Symbol.asyncIterator]: () => iterator,
        },
        { signal },
      )
        .parallel(3)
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

    // Every source takes a signal, a sync one too.
    expectTypeOf(Yielded.from([1], { signal }).toArray()).toEqualTypeOf<
      number[]
    >();
    expectTypeOf(Yielded.from([1], {}).toArray()).toEqualTypeOf<number[]>();
    expectTypeOf(
      Yielded.from([1], { signal }).awaited().parallel(2).toArray(),
    ).toEqualTypeOf<Promise<number[]>>();

    // awaited() and parallel() take no options, in any flow.
    // @ts-expect-error
    Yielded.from([1]).awaited({ signal });
    // @ts-expect-error
    Yielded.from([1]).parallel(2, { signal });
    // @ts-expect-error
    Yielded.from([1]).awaited().parallel(2, { signal });
    // @ts-expect-error
    Yielded.from([1]).parallel(2).parallel(3, { signal });
    // @ts-expect-error
    Yielded.from([1]).parallel(2).awaited({ signal });

    // withSignal is gone from every flow.
    expectTypeOf(Yielded.from([1])).not.toHaveProperty("withSignal");
    expectTypeOf(Yielded.from([1]).awaited()).not.toHaveProperty("withSignal");
    expectTypeOf(Yielded.from([1]).parallel(2)).not.toHaveProperty(
      "withSignal",
    );
    expect("withSignal" in Yielded.from([1])).toBe(false);
  });
});
