import { getEventListeners } from "node:events";
import { describe, expect, test, vi } from "vitest";
import { Yielded, type ICreateOperator } from "../src/index.ts";
import { later, tracked, trackedAsync } from "./utils.ts";

// The `signal` option: Yielded(source, …operators, { signal }).

/** Untyped, for the blocks whose operators are spread. */
const compose = Yielded.compose as (...rest: unknown[]) => ICreateOperator<any>;

describe("a sync source", () => {
  test("rejects with the signal's reason at the read after the abort, and closes the source", async () => {
    const controller = new AbortController();
    const { source, log } = tracked();
    const seen: number[] = [];
    const pipeline = Yielded(
      source,
      Yielded.tap((n) => {
        seen.push(n);
        if (n === 2) controller.abort();
      }),
      { signal: controller.signal },
    );
    const error = await pipeline.toArray().catch((reason: unknown) => reason);
    expect(error).toBe(controller.signal.reason);
    expect(error).toHaveProperty("name", "AbortError");
    expect(seen).toEqual([1, 2]);
    expect(log).toEqual({ reads: 2, closed: true });
  });

  test("reads nothing when the signal is aborted already", async () => {
    const reason = new Error("stop");
    const { source, log } = tracked();
    const pipeline = Yielded(source, { signal: AbortSignal.abort(reason) });
    await expect(pipeline.toArray()).rejects.toBe(reason);
    expect(log.reads).toBe(0);
  });

  test("a signal that is aborted already closes the source once, and waits for nothing", async () => {
    const reason = new Error("stop");
    let closes = 0;
    const source = {
      next: async () => ({ done: false as const, value: 1 }),
      return: async () => {
        closes++;
        await later(undefined, 30);
        throw new Error("close failed"); // dropped: the reason is the caller's
      },
      [Symbol.asyncIterator]() {
        return this;
      },
    };
    const pipeline = Yielded(source, { signal: AbortSignal.abort(reason) });
    const started = performance.now();
    await expect(pipeline.next()).rejects.toBe(reason);
    await expect(pipeline.next()).rejects.toBe(reason);
    expect(performance.now() - started).toBeLessThan(20);
    await pipeline.return();
    expect(closes).toBe(1);
  });
});

describe("async work", () => {
  test("rejects with the signal's reason, and drops what is running", async () => {
    const controller = new AbortController();
    const { source, log } = tracked();
    const settled: number[] = [];
    const result = Yielded(
      source,
      Yielded.map((n) => later(n, n === 2 ? 60 : 1)),
      Yielded.tap((n) => settled.push(n)),
      { signal: controller.signal },
    ).toArray();
    setTimeout(() => controller.abort(), 20);
    const error = await result.catch((reason: unknown) => reason);
    expect(error).toBe(controller.signal.reason);
    expect(error).toHaveProperty("name", "AbortError");
    await later(undefined, 60);
    // Item 2 was running at the abort, and goes no further once it settles.
    expect(settled).toEqual([1]);
    expect(log).toEqual({ reads: 2, closed: true });
  });

  test("an abort while a sync operator has items left stops them", async () => {
    const controller = new AbortController();
    const seen: number[] = [];
    const result = Yielded(
      [[1, 2, 3]],
      Yielded.flat(),
      Yielded.tap((n) => {
        seen.push(n);
        if (n === 2) controller.abort("enough");
      }),
      { signal: controller.signal },
    ).toArray();
    await expect(result).rejects.toBe("enough");
    expect(seen).toEqual([1, 2]);
  });

  test("return() waits for the read that is running, then closes the source", async () => {
    const { source, log } = trackedAsync();
    const pipeline = Yielded(source, Yielded.drop(0));
    const reading = pipeline.next();
    const closing = pipeline.return();
    expect(await reading).toEqual({ done: false, value: 1 });
    expect(await closing).toEqual({ done: true, value: undefined });
    expect(log).toEqual({ reads: 1, closed: true });
  });

  test("stops reading an async source", async () => {
    const controller = new AbortController();
    const { source, log } = trackedAsync();
    const result = Yielded(
      source,
      Yielded.tap((n) => {
        if (n === 3) controller.abort("enough");
      }),
      { signal: controller.signal },
    ).consume();
    await expect(result).rejects.toBe("enough");
    expect(log).toEqual({ reads: 3, closed: true });
  });

  /** Never settles, as a request that hangs. */
  const hang = () => new Promise<never>(() => {});
  const asyncSource = (
    next: () => Promise<IteratorResult<number, undefined>>,
    onReturn?: () => Promise<IteratorResult<number, undefined>>,
  ): AsyncIterable<number> => ({
    [Symbol.asyncIterator]: () => ({ next, return: onReturn }),
  });
  const aborting = () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort("enough"), 5);
    return { signal: controller.signal };
  };

  test.each([
    ["a callback", () => Yielded([1], Yielded.map(hang), aborting())],
    [
      "a block",
      () =>
        Yielded([1, 2, 3], Yielded.compose(Yielded.map(hang)), {
          ...aborting(),
          concurrent: [2, "unordered"],
        }),
    ],
    ["a source's next()", () => Yielded(asyncSource(hang), aborting())],
    [
      "closing the source",
      () =>
        Yielded(
          asyncSource(async () => ({ done: false, value: 1 }), hang),
          Yielded.take(1),
          aborting(),
        ),
    ],
  ] as [string, () => { toArray(): Promise<unknown> }][])(
    "an abort interrupts %s that never settles",
    async (_name, create) => {
      await expect(create().toArray()).rejects.toBe("enough");
    },
  );

  test("an abort from a callback that then never settles interrupts it", async () => {
    const controller = new AbortController();
    const result = Yielded(
      [1],
      Yielded.map(() => {
        controller.abort("enough");
        return hang();
      }),
      { signal: controller.signal },
    ).toArray();
    await expect(result).rejects.toBe("enough");
  });

  test("an async source in the middle of a read is closed once that is done", async () => {
    const log: string[] = [];
    const source = (async function* () {
      try {
        await later(undefined, 20);
        log.push("read");
        yield 1;
      } finally {
        log.push("closed");
      }
    })();
    await expect(Yielded(source, aborting()).toArray()).rejects.toBe("enough");
    expect(log).toEqual([]);
    await later(undefined, 30);
    expect(log).toEqual(["read", "closed"]);
  });

  test("what rejects after the abort is not an unhandled rejection", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      const fail = () =>
        later(undefined, 15).then(() => Promise.reject("late"));
      const failing = Yielded.map(fail);
      await expect(Yielded([1], failing, aborting()).toArray()).rejects.toBe(
        "enough",
      );
      await expect(
        Yielded([1, 2], Yielded.compose(failing), {
          ...aborting(),
          concurrent: [2, "unordered"],
        }).toArray(),
      ).rejects.toBe("enough");
      await expect(
        Yielded(asyncSource(fail), aborting()).toArray(),
      ).rejects.toBe("enough");
      await later(undefined, 30);
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  test("nor is what a callback returns as it aborts, among several items at once", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      const controller = new AbortController();
      // Its generator is dropped by the abort before the line has its answer.
      const failing = Yielded.map((n: number) => {
        if (n === 3) controller.abort("enough");
        return later(undefined, 5).then(() => Promise.reject(`late ${n}`));
      });
      await expect(
        Yielded([1, 2, 3], failing, {
          signal: controller.signal,
          concurrent: 3,
        }).toArray(),
      ).rejects.toBe("enough");
      await later(undefined, 30);
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  test("a pipeline adds one listener, and removes it when it ends", async () => {
    const { signal } = new AbortController();
    const added = vi.spyOn(signal, "addEventListener");
    const listeners = () => getEventListeners(signal, "abort").length;
    const double = Yielded.map((n: number) => later(n * 2));
    const create = () => Yielded([1, 2, 3], double, { signal });

    const read = create();
    await read.next();
    await read.next();
    expect(listeners()).toBe(1);
    await read.toArray();
    expect(listeners()).toBe(0);
    expect(added).toHaveBeenCalledTimes(1);

    const returned = create();
    await returned.next();
    await returned.return();
    expect(listeners()).toBe(0);

    const fail = () => {
      throw new Error("failed");
    };
    const failed = Yielded([1], Yielded.map(fail), { signal });
    await expect(failed.toArray()).rejects.toThrow("failed");
    expect(listeners()).toBe(0);

    // One that is refused at the start never adds it.
    const notASource = 1 as unknown as number[];
    expect(() => Yielded(notASource, { signal })).toThrow(TypeError);
    expect(() => Yielded([1], Yielded.take(-1), { signal })).toThrow(
      RangeError,
    );
    expect(listeners()).toBe(0);
  });

  test.each([
    [{ concurrent: 2 }],
    [{ concurrent: 3 }],
    [{ concurrent: [2, "unordered"] }],
    [{ concurrent: [3, "unordered"] }],
  ] as const)(
    "a callback's abort wins over an item that is ready, with %j",
    async (options) => {
      const controller = new AbortController();
      const pipeline = Yielded(
        [1, 2, 3, 4, 5],
        Yielded.map(async (n) => {
          await null; // item 1 is ready when item 2's callback aborts
          if (n === 2) controller.abort("enough");
          return n;
        }),
        { signal: controller.signal, ...options },
      );
      await expect(pipeline.first()).rejects.toBe("enough");
    },
  );

  test("written out: an abort between two reads closes the source", async () => {
    let closed = false;
    function* numbers() {
      try {
        yield 1;
        yield 2;
        yield 3;
      } finally {
        closed = true;
      }
    }
    const controller = new AbortController();
    const pipeline = Yielded(
      numbers(),
      Yielded.map((n) => n * 2),
      { signal: controller.signal },
    );

    const first = await pipeline.next();
    expect(first).toEqual({ done: false, value: 2 });

    controller.abort("enough"); // nothing is being read right now

    await expect(pipeline.next()).rejects.toBe("enough");
    expect(closed).toBe(true);
  });

  describe.each([
    [{}],
    [{ concurrent: [2, "one-per-step"] }],
    [{ concurrent: 2 }],
    [{ concurrent: [2, "unordered"] }],
  ] as const)("an abort between two reads, with %j", (options) => {
    const double = Yielded.map((n: number) => n * 2);

    test("closes a sync source at the next read, which rejects", async () => {
      const controller = new AbortController();
      const { source, log } = tracked();
      const pipeline = Yielded(source, double, {
        signal: controller.signal,
        ...options,
      });
      expect(await pipeline.next()).toEqual({ done: false, value: 2 });
      controller.abort("enough");
      await expect(pipeline.next()).rejects.toBe("enough");
      await later(undefined, 5);
      expect(log.closed).toBe(true);
    });

    test("closes an async source at the next read, which rejects", async () => {
      const controller = new AbortController();
      const { source, log } = trackedAsync();
      const pipeline = Yielded(source, double, {
        signal: controller.signal,
        ...options,
      });
      expect(await pipeline.next()).toEqual({ done: false, value: 2 });
      controller.abort("enough");
      await expect(pipeline.next()).rejects.toBe("enough");
      await later(undefined, 5);
      expect(log.closed).toBe(true);
    });

    test("leaves nothing open after a `for await` loop that was busy", async () => {
      const controller = new AbortController();
      const { source, log } = trackedAsync();
      const pipeline = Yielded(source, double, {
        signal: controller.signal,
        ...options,
      });
      const reading = (async () => {
        for await (const item of pipeline) {
          if (item === 4) controller.abort("enough");
          await later(undefined, 5);
        }
      })();
      await expect(reading).rejects.toBe("enough");
      await later(undefined, 5);
      expect(log.closed).toBe(true);
    });

    test("closes the source once, however many reads come after it", async () => {
      const controller = new AbortController();
      let reads = 0;
      let closes = 0;
      const source = {
        next: () => ({ done: false as const, value: ++reads }),
        return: () => {
          closes++;
          return { done: true as const, value: undefined };
        },
        [Symbol.iterator]() {
          return this;
        },
      };
      const pipeline = Yielded(source, double, {
        signal: controller.signal,
        ...options,
      });
      await pipeline.next();
      controller.abort("enough");
      await expect(pipeline.next()).rejects.toBe("enough");
      await expect(pipeline.next()).rejects.toBe("enough");
      await pipeline.return();
      await later(undefined, 5);
      expect(closes).toBe(1);
    });
  });

  test("stops a concurrent block", async () => {
    const controller = new AbortController();
    const { source, log } = tracked();
    const result = Yielded(
      source,
      Yielded.compose(Yielded.map((n) => later(n, 10))),
      { signal: controller.signal, concurrent: [2, "unordered"] },
    ).consume();
    setTimeout(() => controller.abort(), 35);
    const error = await result.catch((reason: unknown) => reason);
    expect(error).toBe(controller.signal.reason);
    const readsAtAbort = log.reads;
    await later(undefined, 40);
    expect(log.reads).toBe(readsAtAbort);
    expect(log.closed).toBe(true);
  });

  const blocks = [
    [
      "a block",
      (count: number, ...operators: ICreateOperator<any>[]) =>
        compose(...operators),
    ],
    [
      "a block in a block",
      (count: number, ...operators: ICreateOperator<any>[]) =>
        compose(compose(...operators)),
    ],
  ] as [
    string,
    (
      count: number,
      ...operators: ICreateOperator<any>[]
    ) => ICreateOperator<any>,
  ][];
  const aborts = async (
    _name: string,
    block: (
      count: number,
      ...operators: ICreateOperator<any>[]
    ) => ICreateOperator<any>,
  ) => {
    const controller = new AbortController();
    const { source, log } = tracked();
    const calls: string[] = [];
    const settled: number[] = [];
    const step = (name: string) =>
      Yielded.map(async (n: number) => {
        calls.push(`${name} ${n}`);
        await later(undefined, n * 20);
        settled.push(n);
        return n;
      });
    const result = Yielded(source, block(2, step("first"), step("second")), {
      signal: controller.signal,
      concurrent: 2,
    }).toArray();
    setTimeout(() => controller.abort(), 5);
    const error = await result.catch((reason: unknown) => reason);
    expect(error).toBe(controller.signal.reason);
    expect(settled).toEqual([]);
    expect(log.closed).toBe(true);
    await later(undefined, 60);
    expect(calls).toEqual(["first 1", "first 2"]);
  };
  const title = "%s rejects at the abort, and calls no further callback";
  test.each(blocks)(title, aborts);

  test("rejects without reading when the signal is aborted already", async () => {
    const { source, log } = trackedAsync();
    const result = Yielded(source, { signal: AbortSignal.abort() }).toArray();
    await expect(result).rejects.toHaveProperty("name", "AbortError");
    expect(log.reads).toBe(0);
  });
});

describe("the option", () => {
  test("no signal, or undefined, gives a pipeline nothing aborts", async () => {
    expect(await Yielded([1], {}).toArray()).toEqual([1]);
    expect(await Yielded([1], { signal: undefined }).toArray()).toEqual([1]);
    expect(await Yielded([1], Yielded.take(1), undefined).toArray()).toEqual([
      1,
    ]);
  });

  test("a signal that isn't an AbortSignal throws a TypeError when Yielded is called", () => {
    const signal = {} as AbortSignal;
    expect(() => Yielded([1], { signal })).toThrow(TypeError);
    expect(() => Yielded([1], { signal })).toThrow("signal must be");
  });

  test("a pipeline that finished doesn't hear a later abort", async () => {
    const controller = new AbortController();
    const result = await Yielded([1, 2], {
      signal: controller.signal,
    }).toArray();
    controller.abort();
    expect(result).toEqual([1, 2]);
  });
});
