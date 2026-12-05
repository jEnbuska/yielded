import { getEventListeners } from "node:events";
import { describe, expect, test } from "vitest";
import { type IAsyncYielded, Yielded } from "../src/index.ts";

// #258: the operators see the abort of the pipeline's signal, given to
// `Yielded.from` for an async source, to `awaited()` or to `parallel()`. Once
// it aborts, the resolver rejects with its reason right away, but a step that
// was waiting then (on a slow callback, source or inner iterable), or that a
// `parallel(n)` after it pulls again, used to go on: calling callbacks and
// reading inner iterables after the abort. The operators read the signal when
// they run, so one given after them stops them too.

const abortReason = new Error("aborted by the test");

/** Lets the work still in progress after the resolver settled finish. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

/**
 * A gate for the test to hold items at: `hold(value)` waits until `open()`,
 * and `reached` settles once the first item waits there.
 */
function createGate() {
  const reached = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  return {
    reached: reached.promise,
    open: () => gate.resolve(),
    hold<T>(value: T): Promise<T> {
      reached.resolve();
      return gate.promise.then(() => value);
    },
  };
}

/** Counts the calls of `callback()` made after `signal` aborted. */
function lateCalls(signal: AbortSignal) {
  const counter = {
    count: 0,
    callback() {
      if (signal.aborted) counter.count++;
    },
  };
  return counter;
}

/**
 * An inner iterable that counts the items read from it after `signal`
 * aborted, and whether it was closed.
 */
function trackedInner(signal: AbortSignal, items: number[]) {
  const state = { readAfterAbort: 0, closed: false };
  function* generator() {
    try {
      for (const item of items) {
        if (signal.aborted) state.readAfterAbort++;
        yield item;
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

describe("an async step's callback doesn't start after the abort", () => {
  // Each operator gets item 2 only after the abort, from an upstream that
  // was still waiting for it when the signal aborted.
  const upstreams = [
    {
      name: "an async map",
      create: (signal: AbortSignal, hold: (n: number) => Promise<number>) =>
        Yielded.from([1, 2, 3])
          .awaited({ signal })
          .map((n) => (n === 2 ? hold(n) : n)),
    },
    {
      name: "a sync map's Promise, awaited",
      create: (signal: AbortSignal, hold: (n: number) => Promise<number>) =>
        Yielded.from([1, 2, 3])
          .map((n) => (n === 2 ? hold(n) : n))
          .awaited({ signal }),
    },
    {
      name: "an async source",
      create: (signal: AbortSignal, hold: (n: number) => Promise<number>) =>
        Yielded.from(
          (async function* () {
            for (const n of [1, 2, 3]) yield n === 2 ? await hold(n) : n;
          })(),
          { signal },
        ),
    },
  ];

  const operators: Array<{
    name: string;
    apply: (
      pipeline: IAsyncYielded<number>,
      callback: () => void,
    ) => IAsyncYielded<unknown>;
  }> = [
    { name: "map", apply: (p, callback) => p.map((n) => (callback(), n)) },
    {
      name: "filter",
      apply: (p, callback) => p.filter(() => (callback(), true)),
    },
    { name: "tap", apply: (p, callback) => p.tap(callback) },
    {
      name: "flatMap",
      apply: (p, callback) => p.flatMap((n) => (callback(), [n])),
    },
    {
      name: "takeWhile",
      apply: (p, callback) => p.takeWhile(() => (callback(), true)),
    },
    {
      name: "chunkBy",
      apply: (p, callback) => p.chunkBy((n) => (callback(), n)),
    },
    {
      name: "mapPairwise",
      apply: (p, callback) => p.mapPairwise((a, b) => (callback(), a + b)),
    },
    {
      name: "batch",
      apply: (p, callback) => p.batch(() => (callback(), true)),
    },
    {
      name: "sorted",
      apply: (p, callback) => p.sorted((a, b) => (callback(), a - b)),
    },
  ];

  test.each(operators)(
    "$name, with the signal given by a parallel() after it",
    async (operator) => {
      const controller = new AbortController();
      const { signal } = controller;
      const gate = createGate();
      const late = lateCalls(signal);
      const result = operator
        .apply(
          Yielded.from([1, 2, 3])
            .awaited()
            .map((n) => (n === 2 ? gate.hold(n) : n)),
          late.callback,
        )
        .parallel(1, { signal })
        .toArray();
      await gate.reached;
      controller.abort(abortReason);
      await expect(result).rejects.toBe(abortReason);
      gate.open();
      await settle();
      expect(late.count).toBe(0);
      expect(getEventListeners(signal, "abort")).toHaveLength(0);
    },
  );

  upstreams.forEach((upstream) => {
    describe(`after ${upstream.name}`, () => {
      operators.forEach((operator) => {
        test(operator.name, async () => {
          const controller = new AbortController();
          const { signal } = controller;
          const gate = createGate();
          const late = lateCalls(signal);
          const result = operator
            .apply(upstream.create(signal, gate.hold), late.callback)
            .toArray();
          await gate.reached;
          controller.abort(abortReason);
          await expect(result).rejects.toBe(abortReason);
          gate.open();
          await settle();
          expect(late.count).toBe(0);
          expect(getEventListeners(signal, "abort")).toHaveLength(0);
        });
      });
    });
  });
});

describe("async flatMap after the abort", () => {
  test("doesn't read the inner iterable its mapper returns", async () => {
    const controller = new AbortController();
    const { signal } = controller;
    const gate = createGate();
    const inner = trackedInner(signal, [1, 2, 3]);
    const result = Yielded.from([1])
      .awaited({ signal })
      .flatMap(() => gate.hold(inner.asyncGenerator()))
      .toArray();
    await gate.reached;
    controller.abort(abortReason);
    await expect(result).rejects.toBe(abortReason);
    gate.open();
    await settle();
    expect(inner.state.readAfterAbort).toBe(0);
  });
});

describe("a parallel(n) doesn't resume the async steps before it after the abort", () => {
  // parallel(3) asks the async step before it for three items at once. An
  // async generator answers them one after the other, so the two it hasn't
  // answered yet when the signal aborts used to run after the abort.

  // In each test, parallel(3) pulls the step itself, with nothing that
  // checks the signal in between.

  test("flatMap's inner iterable", async () => {
    const controller = new AbortController();
    const { signal } = controller;
    const gate = createGate();
    const state = { readAfterAbort: 0, closed: false };
    async function* inner() {
      try {
        yield await gate.hold(1);
        for (const n of [2, 3, 4, 5, 6]) {
          if (signal.aborted) state.readAfterAbort++;
          yield n;
        }
      } finally {
        state.closed = true;
      }
    }
    const result = Yielded.from([1])
      .awaited()
      .flatMap(() => inner())
      .parallel(3, { signal })
      .toArray();
    await gate.reached;
    controller.abort(abortReason);
    await expect(result).rejects.toBe(abortReason);
    gate.open();
    await settle();
    expect(state.readAfterAbort).toBe(0);
    expect(state.closed).toBe(true);
    expect(getEventListeners(signal, "abort")).toHaveLength(0);
  });

  test("lift's middleware", async () => {
    const controller = new AbortController();
    const { signal } = controller;
    const gate = createGate();
    const late = lateCalls(signal);
    let closed = false;
    const result = Yielded.from([1, 2])
      .awaited()
      .lift(async function* (generator) {
        try {
          for await (const next of generator) {
            for (let i = 0; i < 3; i++) {
              late.callback();
              yield await gate.hold(next);
            }
          }
        } finally {
          closed = true;
        }
      })
      .parallel(3, { signal })
      .toArray();
    await gate.reached;
    controller.abort(abortReason);
    await expect(result).rejects.toBe(abortReason);
    gate.open();
    await settle();
    expect(late.count).toBe(0);
    expect(closed).toBe(true);
  });

  test("sorted's buffer", async () => {
    const controller = new AbortController();
    const { signal } = controller;
    const gate = createGate();
    const late = lateCalls(signal);
    const result = Yielded.from([3, 1, 2, 5, 4])
      .awaited()
      .sorted((a, b) => a - b)
      .map((n) => (late.callback(), gate.hold(n)))
      .parallel(3, { signal })
      .toArray();
    await gate.reached;
    controller.abort(abortReason);
    await expect(result).rejects.toBe(abortReason);
    gate.open();
    await settle();
    expect(late.count).toBe(0);
  });

  test("the sync steps before awaited()", async () => {
    const controller = new AbortController();
    const { signal } = controller;
    const gate = createGate();
    const late = lateCalls(signal);
    const inner = trackedInner(signal, [1, 2, 3, 4, 5, 6]);
    // awaited() waits for the Promise the sync map gives, while parallel(3)'s
    // other two pulls wait for it.
    const result = Yielded.from([1])
      .flatMap(() => inner.generator())
      .map((n) => (late.callback(), gate.hold(n)))
      .awaited()
      .parallel(3, { signal })
      .toArray();
    await gate.reached;
    controller.abort(abortReason);
    await expect(result).rejects.toBe(abortReason);
    gate.open();
    await settle();
    expect(late.count).toBe(0);
    expect(inner.state.readAfterAbort).toBe(0);
    expect(inner.state.closed).toBe(true);
  });
});

describe("the parallel steps before a parallel(m) stop at the abort", () => {
  // parallel(m) after parallel(n) reads the steps before it through an
  // awaited() of its own, which passes return() on only once it has an item
  // to give and nothing waits for the next. Until then, those steps used to
  // go on reading flatMap's inner iterables and calling callbacks.
  test("parallel(3) flatMap, map, then parallel(2)", async () => {
    const controller = new AbortController();
    const { signal } = controller;
    const late = lateCalls(signal);
    // The first item waits for `first`, every other one for `rest`, so the
    // first one settles on its own after the abort.
    const first = Promise.withResolvers<void>();
    const rest = Promise.withResolvers<void>();
    const reached = Promise.withResolvers<void>();
    let calls = 0;
    const inners = [1, 2, 3].map(() =>
      trackedInner(signal, [1, 2, 3, 4, 5, 6, 7, 8]),
    );
    const result = Yielded.from([0, 1, 2])
      .parallel(3)
      .flatMap((i) => inners[i]!.generator())
      .map(async (n) => {
        late.callback();
        if (++calls === 3) reached.resolve();
        await (calls === 1 ? first.promise : rest.promise);
        return n;
      })
      .parallel(2, { signal })
      .map((n) => (late.callback(), n))
      .toArray();
    await reached.promise;
    controller.abort(abortReason);
    await expect(result).rejects.toBe(abortReason);
    first.resolve();
    await settle();
    expect(late.count).toBe(0);
    for (const inner of inners) expect(inner.state.readAfterAbort).toBe(0);
    rest.resolve();
    await settle();
    expect(getEventListeners(signal, "abort")).toHaveLength(0);
  });
});

describe("the parallel flow's callbacks in progress at the abort", () => {
  test("flatMap doesn't read the inner iterable its mapper returns", async () => {
    const controller = new AbortController();
    const { signal } = controller;
    const gate = createGate();
    const inners = [0, 1].map(() => trackedInner(signal, [1, 2, 3]));
    const result = Yielded.from([0, 1])
      .parallel(2, { signal })
      .flatMap((i) => gate.hold(inners[i]!.generator()))
      .toArray();
    await gate.reached;
    controller.abort(abortReason);
    await expect(result).rejects.toBe(abortReason);
    gate.open();
    await settle();
    for (const inner of inners) expect(inner.state.readAfterAbort).toBe(0);
  });

  test("batch's predicates waiting for their turn don't start", async () => {
    const controller = new AbortController();
    const { signal } = controller;
    const gate = createGate();
    const late = lateCalls(signal);
    // batch calls its predicate for one item at a time: the other two items
    // in flight wait behind the first one's.
    const result = Yielded.from([1, 2, 3, 4])
      .parallel(3, { signal })
      .batch(() => (late.callback(), gate.hold(true)))
      .toArray();
    await gate.reached;
    controller.abort(abortReason);
    await expect(result).rejects.toBe(abortReason);
    gate.open();
    await settle();
    expect(late.count).toBe(0);
  });
});

describe("an error after the abort, before awaited()", () => {
  test("isn't an unhandled rejection", async () => {
    const controller = new AbortController();
    const { signal } = controller;
    const gate = createGate();
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      const result = Yielded.from([1, 2, 3])
        .parallel(2)
        .map(async (n) => {
          await gate.hold(n);
          throw new Error(`rejected after the abort: ${n}`);
        })
        .awaited({ signal })
        .toArray();
      await gate.reached;
      controller.abort(abortReason);
      await expect(result).rejects.toBe(abortReason);
      gate.open();
      await settle();
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
    expect(unhandled).toStrictEqual([]);
  });
});

describe("the async source after the abort", () => {
  test("drops the item it was reading, even for lift's middleware", async () => {
    const controller = new AbortController();
    const { signal } = controller;
    const gate = createGate();
    const received: number[] = [];
    const result = Yielded.from(
      (async function* () {
        yield 1;
        yield await gate.hold(2);
        yield 3;
      })(),
      { signal },
    )
      .lift(async function* (generator) {
        for await (const next of generator) {
          received.push(next);
          yield next;
        }
      })
      .toArray();
    await gate.reached;
    controller.abort(abortReason);
    await expect(result).rejects.toBe(abortReason);
    gate.open();
    await settle();
    expect(received).toStrictEqual([1]);
  });
});

describe("one abort listener is left on the signal after a run", () => {
  test("of every operator that checks the signal, run to the end", async () => {
    const controller = new AbortController();
    const { signal } = controller;
    const result = await Yielded.from([3, 1, 2])
      .flatMap((n) => [n])
      .lift(function* (generator) {
        yield* generator;
      })
      .awaited({ signal })
      .map((n) => n)
      .filter(() => true)
      .tap(() => {})
      .flatMap((n) => [n])
      .takeWhile(() => true)
      .mapPairwise((a, b) => a + b)
      .chunkBy((n) => n)
      .batch(() => false)
      .flat(2)
      .sorted((a, b) => a - b)
      .lift(async function* (generator) {
        yield* generator;
      })
      .parallel(2)
      .map((n) => n)
      .parallel(3)
      .map((n) => n)
      .toArray();
    expect(result.toSorted((a, b) => a - b)).toStrictEqual([3, 4]);
    expect(getEventListeners(signal, "abort")).toHaveLength(1);
  });
});
