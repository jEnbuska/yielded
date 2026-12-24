import { getEventListeners } from "node:events";
import { setInterval } from "node:timers/promises";
import { describe, expect, test, vi } from "vitest";
import { Yielded, type ICreateOperator } from "../src/index.ts";
import { later, noting, range, tracked, trackedAsync } from "./utils.ts";

// The `signal` option: Yielded(source, …operators, { signal }).

/** Untyped, for the blocks whose operators are spread. */
const compose = Yielded.compose as (...rest: unknown[]) => ICreateOperator<any>;

describe("a sync source", () => {
  test("rejects with the signal's reason at the read after the abort, and closes the source", async () => {
    const controller = new AbortController();
    const { source, log } = tracked(range(Infinity));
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
    const { source, log } = tracked(range(Infinity));
    const pipeline = Yielded(source, {
      signal: AbortSignal.abort(reason),
    });
    await expect(pipeline.toArray()).rejects.toBe(reason);
    expect(log.reads).toBe(0);
  });

  test("a signal that is aborted already closes the source once, and waits for nothing", async () => {
    const reason = new Error("stop");
    let closes = 0;
    const slowClosingSource = {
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
    const pipeline = Yielded(slowClosingSource, {
      signal: AbortSignal.abort(reason),
    });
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
    const { source, log } = tracked(range(Infinity));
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
    const { source, log } = trackedAsync(range(Infinity));
    const pipeline = Yielded(source, Yielded.drop(0));
    const reading = pipeline.next();
    const closing = pipeline.return();
    expect(await reading).toEqual({ done: false, value: 1 });
    expect(await closing).toEqual({ done: true, value: undefined });
    expect(log).toEqual({ reads: 1, closed: true });
  });

  test("stops reading an async source", async () => {
    const controller = new AbortController();
    const { source, log } = trackedAsync(range(Infinity));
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
  const neverSettles = () => new Promise<never>(() => {});
  const asyncSource = (
    next: () => Promise<IteratorResult<number, undefined>>,
    onReturn?: () => Promise<IteratorResult<number, undefined>>,
  ): AsyncIterable<number> => ({
    [Symbol.asyncIterator]: () => ({ next, return: onReturn }),
  });
  const soonAbortingOptions = () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort("enough"), 5);
    return { signal: controller.signal };
  };

  describe("an abort interrupts what never settles", () => {
    test("an abort interrupts a callback that never settles", async () => {
      const controller = new AbortController();
      setTimeout(() => controller.abort("enough"), 5);
      const pipeline = Yielded([1], Yielded.map(neverSettles), {
        signal: controller.signal,
      });
      await expect(pipeline.toArray()).rejects.toBe("enough");
    });

    test("an abort interrupts a block that never settles, with concurrent 2 in unordered", async () => {
      const controller = new AbortController();
      setTimeout(() => controller.abort("enough"), 5);
      const pipeline = Yielded(
        [1, 2, 3],
        Yielded.compose(Yielded.map(neverSettles)),
        {
          signal: controller.signal,
          concurrent: [2, "unordered"],
        },
      );
      await expect(pipeline.toArray()).rejects.toBe("enough");
    });

    test("an abort interrupts a source's next() that never settles", async () => {
      const controller = new AbortController();
      setTimeout(() => controller.abort("enough"), 5);
      const pipeline = Yielded(asyncSource(neverSettles), {
        signal: controller.signal,
      });
      await expect(pipeline.toArray()).rejects.toBe("enough");
    });

    test("an abort interrupts closing the source that never settles", async () => {
      const controller = new AbortController();
      setTimeout(() => controller.abort("enough"), 5);
      const pipeline = Yielded(
        asyncSource(async () => ({ done: false, value: 1 }), neverSettles),
        Yielded.take(1),
        { signal: controller.signal },
      );
      await expect(pipeline.toArray()).rejects.toBe("enough");
    });
  });

  test("an abort from a callback that then never settles interrupts it", async () => {
    const controller = new AbortController();
    const result = Yielded(
      [1],
      Yielded.map(() => {
        controller.abort("enough");
        return neverSettles();
      }),
      { signal: controller.signal },
    ).toArray();
    await expect(result).rejects.toBe("enough");
  });

  test("an async source in the middle of a read is closed once that is done", async () => {
    const log: string[] = [];
    const slowLoggingSource = (async function* () {
      try {
        await later(undefined, 20);
        log.push("read");
        yield 1;
      } finally {
        log.push("closed");
      }
    })();
    await expect(
      Yielded(slowLoggingSource, soonAbortingOptions()).toArray(),
    ).rejects.toBe("enough");
    expect(log).toEqual([]);
    await later(undefined, 30);
    expect(log).toEqual(["read", "closed"]);
  });

  test("what rejects after the abort is not an unhandled rejection", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      const rejectsLate = () =>
        later(undefined, 15).then(() => Promise.reject("late"));
      const lateRejectingOperator = Yielded.map(rejectsLate);
      await expect(
        Yielded([1], lateRejectingOperator, soonAbortingOptions()).toArray(),
      ).rejects.toBe("enough");
      await expect(
        Yielded([1, 2], Yielded.compose(lateRejectingOperator), {
          ...soonAbortingOptions(),
          concurrent: [2, "unordered"],
        }).toArray(),
      ).rejects.toBe("enough");
      await expect(
        Yielded(asyncSource(rejectsLate), soonAbortingOptions()).toArray(),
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
      const abortThenRejectOperator = Yielded.map((n: number) => {
        if (n === 3) controller.abort("enough");
        return later(undefined, 5).then(() => Promise.reject(`late ${n}`));
      });
      await expect(
        Yielded([1, 2, 3], abortThenRejectOperator, {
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
    const addListenerSpy = vi.spyOn(signal, "addEventListener");
    const listenerCount = () => getEventListeners(signal, "abort").length;
    const asyncDoubleOperator = Yielded.map((n: number) => later(n * 2));
    const createPipeline = () =>
      Yielded([1, 2, 3], asyncDoubleOperator, { signal });

    const readPipeline = createPipeline();
    await readPipeline.next();
    await readPipeline.next();
    expect(listenerCount()).toBe(1);
    await readPipeline.next();
    await readPipeline.next(); // the end
    expect(listenerCount()).toBe(0);
    expect(addListenerSpy).toHaveBeenCalledTimes(1);

    const returnedPipeline = createPipeline();
    await returnedPipeline.next();
    await returnedPipeline.return();
    expect(listenerCount()).toBe(0);

    const throwsFailed = () => {
      throw new Error("failed");
    };
    const failedPipeline = Yielded([1], Yielded.map(throwsFailed), { signal });
    await expect(failedPipeline.toArray()).rejects.toThrow("failed");
    expect(listenerCount()).toBe(0);

    // One that is refused at the start never adds it.
    const notASource = 1 as unknown as number[];
    expect(() => Yielded(notASource, { signal })).toThrow(TypeError);
    expect(() => Yielded([1], Yielded.take(-1), { signal })).toThrow(
      RangeError,
    );
    expect(listenerCount()).toBe(0);
  });

  describe("a callback's abort wins over an item that is ready", () => {
    /** Gives each item on after the same wait, and aborts in item 2's callback. */
    const abortAtItem2Operator = (controller: AbortController) => {
      const gate = later(undefined, 5);
      return Yielded.map(async (n: number) => {
        await gate; // both callbacks go on together: item 1 is ready when item 2's callback aborts
        if (n === 2) controller.abort("enough");
        return n;
      });
    };

    test("concurrent 2 in many-per-step: first() rejects with the abort's reason, though item 1 is ready", async () => {
      const controller = new AbortController();
      const pipeline = Yielded(
        [1, 2, 3, 4, 5],
        abortAtItem2Operator(controller),
        {
          signal: controller.signal,
          concurrent: 2,
        },
      );
      await expect(pipeline.first()).rejects.toBe("enough");
    });

    test("concurrent 3 in many-per-step: first() rejects with the abort's reason, though item 1 is ready", async () => {
      const controller = new AbortController();
      const pipeline = Yielded(
        [1, 2, 3, 4, 5],
        abortAtItem2Operator(controller),
        {
          signal: controller.signal,
          concurrent: 3,
        },
      );
      await expect(pipeline.first()).rejects.toBe("enough");
    });

    test("concurrent 2 in unordered: first() rejects with the abort's reason, though item 1 is ready", async () => {
      const controller = new AbortController();
      const pipeline = Yielded(
        [1, 2, 3, 4, 5],
        abortAtItem2Operator(controller),
        {
          signal: controller.signal,
          concurrent: [2, "unordered"],
        },
      );
      await expect(pipeline.first()).rejects.toBe("enough");
    });

    test("concurrent 3 in unordered: first() rejects with the abort's reason, though item 1 is ready", async () => {
      const controller = new AbortController();
      const pipeline = Yielded(
        [1, 2, 3, 4, 5],
        abortAtItem2Operator(controller),
        {
          signal: controller.signal,
          concurrent: [3, "unordered"],
        },
      );
      await expect(pipeline.first()).rejects.toBe("enough");
    });
  });

  test("written out: an abort between two reads closes the source", async () => {
    let closed = false;
    function* oneToThreeSource() {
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
      oneToThreeSource(),
      Yielded.map((n) => n * 2),
      { signal: controller.signal },
    );

    const first = await pipeline.next();
    expect(first).toEqual({ done: false, value: 2 });

    controller.abort("enough"); // nothing is being read right now

    await expect(pipeline.next()).rejects.toBe("enough");
    expect(closed).toBe(true);
  });

  describe("an abort between two reads", () => {
    const doubleOperator = Yielded.map((n: number) => n * 2);
    /** A sync source without end that counts how many times it is closed. */
    const closeCountingSource = () => {
      const log = { reads: 0, closes: 0 };
      const source = {
        next: () => ({ done: false as const, value: ++log.reads }),
        return: () => {
          log.closes++;
          return { done: true as const, value: undefined };
        },
        [Symbol.iterator]() {
          return this;
        },
      };
      return { source, log };
    };
    /** A reader that is busy for a while with each item, and aborts at item 4. */
    const abortAtItem4InBusyLoop = async (
      pipeline: AsyncIterable<number>,
      controller: AbortController,
    ) => {
      for await (const item of pipeline) {
        if (item === 4) controller.abort("enough");
        await later(undefined, 5);
      }
    };

    describe("closes a sync source at the next read, which rejects", () => {
      test("one item at a time: the read after the abort rejects, and the sync source is closed", async () => {
        const controller = new AbortController();
        const { source, log } = tracked(range(Infinity));
        const pipeline = Yielded(source, doubleOperator, {
          signal: controller.signal,
        });
        expect(await pipeline.next()).toEqual({ done: false, value: 2 });
        controller.abort("enough");
        await expect(pipeline.next()).rejects.toBe("enough");
        await later(undefined, 5);
        expect(log.closed).toBe(true);
      });

      test("concurrent 2 in one-per-step: the read after the abort rejects, and the sync source is closed", async () => {
        const controller = new AbortController();
        const { source, log } = tracked(range(Infinity));
        const pipeline = Yielded(source, doubleOperator, {
          signal: controller.signal,
          concurrent: [2, "one-per-step"],
        });
        expect(await pipeline.next()).toEqual({ done: false, value: 2 });
        controller.abort("enough");
        await expect(pipeline.next()).rejects.toBe("enough");
        await later(undefined, 5);
        expect(log.closed).toBe(true);
      });

      test("concurrent 2 in many-per-step: the read after the abort rejects, and the sync source is closed", async () => {
        const controller = new AbortController();
        const { source, log } = tracked(range(Infinity));
        const pipeline = Yielded(source, doubleOperator, {
          signal: controller.signal,
          concurrent: 2,
        });
        expect(await pipeline.next()).toEqual({ done: false, value: 2 });
        controller.abort("enough");
        await expect(pipeline.next()).rejects.toBe("enough");
        await later(undefined, 5);
        expect(log.closed).toBe(true);
      });

      test("concurrent 2 in unordered: the read after the abort rejects, and the sync source is closed", async () => {
        const controller = new AbortController();
        const { source, log } = tracked(range(Infinity));
        const pipeline = Yielded(source, doubleOperator, {
          signal: controller.signal,
          concurrent: [2, "unordered"],
        });
        expect(await pipeline.next()).toEqual({ done: false, value: 2 });
        controller.abort("enough");
        await expect(pipeline.next()).rejects.toBe("enough");
        await later(undefined, 5);
        expect(log.closed).toBe(true);
      });
    });

    describe("closes an async source at the next read, which rejects", () => {
      test("one item at a time: the read after the abort rejects, and the async source is closed", async () => {
        const controller = new AbortController();
        const { source, log } = trackedAsync(range(Infinity));
        const pipeline = Yielded(source, doubleOperator, {
          signal: controller.signal,
        });
        expect(await pipeline.next()).toEqual({ done: false, value: 2 });
        controller.abort("enough");
        await expect(pipeline.next()).rejects.toBe("enough");
        await later(undefined, 5);
        expect(log.closed).toBe(true);
      });

      test("concurrent 2 in one-per-step: the read after the abort rejects, and the async source is closed", async () => {
        const controller = new AbortController();
        const { source, log } = trackedAsync(range(Infinity));
        const pipeline = Yielded(source, doubleOperator, {
          signal: controller.signal,
          concurrent: [2, "one-per-step"],
        });
        expect(await pipeline.next()).toEqual({ done: false, value: 2 });
        controller.abort("enough");
        await expect(pipeline.next()).rejects.toBe("enough");
        await later(undefined, 5);
        expect(log.closed).toBe(true);
      });

      test("concurrent 2 in many-per-step: the read after the abort rejects, and the async source is closed", async () => {
        const controller = new AbortController();
        const { source, log } = trackedAsync(range(Infinity));
        const pipeline = Yielded(source, doubleOperator, {
          signal: controller.signal,
          concurrent: 2,
        });
        expect(await pipeline.next()).toEqual({ done: false, value: 2 });
        controller.abort("enough");
        await expect(pipeline.next()).rejects.toBe("enough");
        await later(undefined, 5);
        expect(log.closed).toBe(true);
      });

      test("concurrent 2 in unordered: the read after the abort rejects, and the async source is closed", async () => {
        const controller = new AbortController();
        const { source, log } = trackedAsync(range(Infinity));
        const pipeline = Yielded(source, doubleOperator, {
          signal: controller.signal,
          concurrent: [2, "unordered"],
        });
        expect(await pipeline.next()).toEqual({ done: false, value: 2 });
        controller.abort("enough");
        await expect(pipeline.next()).rejects.toBe("enough");
        await later(undefined, 5);
        expect(log.closed).toBe(true);
      });
    });

    describe("leaves nothing open after a `for await` loop that was busy", () => {
      test("one item at a time: the loop rejects, and the source is closed", async () => {
        const controller = new AbortController();
        const { source, log } = trackedAsync(range(Infinity));
        const pipeline = Yielded(source, doubleOperator, {
          signal: controller.signal,
        });
        await expect(abortAtItem4InBusyLoop(pipeline, controller)).rejects.toBe(
          "enough",
        );
        await later(undefined, 5);
        expect(log.closed).toBe(true);
      });

      test("concurrent 2 in one-per-step: the loop rejects, and the source is closed", async () => {
        const controller = new AbortController();
        const { source, log } = trackedAsync(range(Infinity));
        const pipeline = Yielded(source, doubleOperator, {
          signal: controller.signal,
          concurrent: [2, "one-per-step"],
        });
        await expect(abortAtItem4InBusyLoop(pipeline, controller)).rejects.toBe(
          "enough",
        );
        await later(undefined, 5);
        expect(log.closed).toBe(true);
      });

      test("concurrent 2 in many-per-step: the loop rejects, and the source is closed", async () => {
        const controller = new AbortController();
        const { source, log } = trackedAsync(range(Infinity));
        const pipeline = Yielded(source, doubleOperator, {
          signal: controller.signal,
          concurrent: 2,
        });
        await expect(abortAtItem4InBusyLoop(pipeline, controller)).rejects.toBe(
          "enough",
        );
        await later(undefined, 5);
        expect(log.closed).toBe(true);
      });

      test("concurrent 2 in unordered: the loop rejects, and the source is closed", async () => {
        const controller = new AbortController();
        const { source, log } = trackedAsync(range(Infinity));
        const pipeline = Yielded(source, doubleOperator, {
          signal: controller.signal,
          concurrent: [2, "unordered"],
        });
        await expect(abortAtItem4InBusyLoop(pipeline, controller)).rejects.toBe(
          "enough",
        );
        await later(undefined, 5);
        expect(log.closed).toBe(true);
      });
    });

    describe("closes the source once, however many reads come after it", () => {
      test("one item at a time: two reads and a return() after the abort close the source once", async () => {
        const controller = new AbortController();
        const { source, log } = closeCountingSource();
        const pipeline = Yielded(source, doubleOperator, {
          signal: controller.signal,
        });
        await pipeline.next();
        controller.abort("enough");
        await expect(pipeline.next()).rejects.toBe("enough");
        await expect(pipeline.next()).rejects.toBe("enough");
        await pipeline.return();
        await later(undefined, 5);
        expect(log.closes).toBe(1);
      });

      test("concurrent 2 in one-per-step: two reads and a return() after the abort close the source once", async () => {
        const controller = new AbortController();
        const { source, log } = closeCountingSource();
        const pipeline = Yielded(source, doubleOperator, {
          signal: controller.signal,
          concurrent: [2, "one-per-step"],
        });
        await pipeline.next();
        controller.abort("enough");
        await expect(pipeline.next()).rejects.toBe("enough");
        await expect(pipeline.next()).rejects.toBe("enough");
        await pipeline.return();
        await later(undefined, 5);
        expect(log.closes).toBe(1);
      });

      test("concurrent 2 in many-per-step: two reads and a return() after the abort close the source once", async () => {
        const controller = new AbortController();
        const { source, log } = closeCountingSource();
        const pipeline = Yielded(source, doubleOperator, {
          signal: controller.signal,
          concurrent: 2,
        });
        await pipeline.next();
        controller.abort("enough");
        await expect(pipeline.next()).rejects.toBe("enough");
        await expect(pipeline.next()).rejects.toBe("enough");
        await pipeline.return();
        await later(undefined, 5);
        expect(log.closes).toBe(1);
      });

      test("concurrent 2 in unordered: two reads and a return() after the abort close the source once", async () => {
        const controller = new AbortController();
        const { source, log } = closeCountingSource();
        const pipeline = Yielded(source, doubleOperator, {
          signal: controller.signal,
          concurrent: [2, "unordered"],
        });
        await pipeline.next();
        controller.abort("enough");
        await expect(pipeline.next()).rejects.toBe("enough");
        await expect(pipeline.next()).rejects.toBe("enough");
        await pipeline.return();
        await later(undefined, 5);
        expect(log.closes).toBe(1);
      });
    });
  });

  test("stops a concurrent block", async () => {
    const controller = new AbortController();
    const { source, log } = tracked(range(Infinity));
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

  describe("an abort while the first of a block's two slow steps runs, with concurrent 2 in many-per-step", () => {
    /** Two steps that write each call to `calls`, take a while, and then write the item to `settled`. */
    const slowStepOperators = () => {
      const calls: string[] = [];
      const settled: number[] = [];
      const slowStepOperator = (name: string) =>
        Yielded.map(async (n: number) => {
          calls.push(`${name} ${n}`);
          await later(undefined, n * 20);
          settled.push(n);
          return n;
        });
      return {
        firstStep: slowStepOperator("first"),
        secondStep: slowStepOperator("second"),
        calls,
        settled,
      };
    };

    test("a block rejects at the abort, and calls no further callback", async () => {
      const controller = new AbortController();
      const { source, log } = tracked(range(Infinity));
      const { firstStep, secondStep, calls, settled } = slowStepOperators();
      const result = Yielded(source, compose(firstStep, secondStep), {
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
    });

    test("a block in a block rejects at the abort, and calls no further callback", async () => {
      const controller = new AbortController();
      const { source, log } = tracked(range(Infinity));
      const { firstStep, secondStep, calls, settled } = slowStepOperators();
      const result = Yielded(source, compose(compose(firstStep, secondStep)), {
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
    });
  });

  test("rejects without reading when the signal is aborted already", async () => {
    const { source, log } = trackedAsync(range(Infinity));
    const result = Yielded(source, {
      signal: AbortSignal.abort(),
    }).toArray();
    await expect(result).rejects.toHaveProperty("name", "AbortError");
    expect(log.reads).toBe(0);
  });
});

describe("an abort tells every generator to return, and waits for none of them", () => {
  const neverCloses = () => new Promise<never>(() => undefined);
  /** An async source whose first read never answers. */
  const neverAnsweringSource = () => ({
    next: () => new Promise<never>(() => undefined),
    [Symbol.asyncIterator]() {
      return this;
    },
  });

  describe("while the reader has an item: before any other read", () => {
    test("one item at a time: both operators are told to return, and the source is closed", async () => {
      const controller = new AbortController();
      const returned: string[] = [];
      const { source, log } = tracked(range(Infinity));
      const pipeline = Yielded(
        source,
        noting<number>("first", returned),
        noting<number>("second", returned),
        { signal: controller.signal },
      );
      expect(await pipeline.next()).toEqual({ done: false, value: 1 });
      controller.abort("enough"); // the reader has item 1, and asks for nothing more
      await later(undefined, 5);
      expect(returned.toSorted()).toEqual(["first", "second"]);
      expect(log.closed).toBe(true);
    });

    test("concurrent 3 in one-per-step: both operators are told to return, and the source is closed", async () => {
      const controller = new AbortController();
      const returned: string[] = [];
      const { source, log } = tracked(range(Infinity));
      const pipeline = Yielded(
        source,
        noting<number>("first", returned),
        noting<number>("second", returned),
        { signal: controller.signal, concurrent: [3, "one-per-step"] },
      );
      expect(await pipeline.next()).toEqual({ done: false, value: 1 });
      controller.abort("enough"); // the reader has item 1, and asks for nothing more
      await later(undefined, 5);
      expect(returned.toSorted()).toEqual(["first", "second"]);
      expect(log.closed).toBe(true);
    });

    test("concurrent 3 in many-per-step: both operators are told to return, and the source is closed", async () => {
      const controller = new AbortController();
      const returned: string[] = [];
      const { source, log } = tracked(range(Infinity));
      const pipeline = Yielded(
        source,
        noting<number>("first", returned),
        noting<number>("second", returned),
        { signal: controller.signal, concurrent: 3 },
      );
      expect(await pipeline.next()).toEqual({ done: false, value: 1 });
      controller.abort("enough"); // the reader has item 1, and asks for nothing more
      await later(undefined, 5);
      expect(returned.toSorted()).toEqual(["first", "second"]);
      expect(log.closed).toBe(true);
    });

    test("concurrent 3 in unordered: both operators are told to return, and the source is closed", async () => {
      const controller = new AbortController();
      const returned: string[] = [];
      const { source, log } = tracked(range(Infinity));
      const pipeline = Yielded(
        source,
        noting<number>("first", returned),
        noting<number>("second", returned),
        { signal: controller.signal, concurrent: [3, "unordered"] },
      );
      expect(await pipeline.next()).toEqual({ done: false, value: 1 });
      controller.abort("enough"); // the reader has item 1, and asks for nothing more
      await later(undefined, 5);
      expect(returned.toSorted()).toEqual(["first", "second"]);
      expect(log.closed).toBe(true);
    });
  });

  describe("while the source's first read hasn't answered", () => {
    test("one item at a time: the read rejects, and both operators are told to return", async () => {
      const controller = new AbortController();
      const returned: string[] = [];
      const pipeline = Yielded(
        neverAnsweringSource(),
        noting("first", returned),
        noting("second", returned),
        { signal: controller.signal },
      );
      const reading = pipeline.next();
      await later(undefined, 5);
      controller.abort("enough");
      await expect(reading).rejects.toBe("enough");
      await later(undefined, 5);
      expect(returned.toSorted()).toEqual(["first", "second"]);
    });

    test("concurrent 3 in one-per-step: the read rejects, and both operators are told to return", async () => {
      const controller = new AbortController();
      const returned: string[] = [];
      const pipeline = Yielded(
        neverAnsweringSource(),
        noting("first", returned),
        noting("second", returned),
        { signal: controller.signal, concurrent: [3, "one-per-step"] },
      );
      const reading = pipeline.next();
      await later(undefined, 5);
      controller.abort("enough");
      await expect(reading).rejects.toBe("enough");
      await later(undefined, 5);
      expect(returned.toSorted()).toEqual(["first", "second"]);
    });

    test("concurrent 3 in many-per-step: the read rejects, and both operators are told to return", async () => {
      const controller = new AbortController();
      const returned: string[] = [];
      const pipeline = Yielded(
        neverAnsweringSource(),
        noting("first", returned),
        noting("second", returned),
        { signal: controller.signal, concurrent: 3 },
      );
      const reading = pipeline.next();
      await later(undefined, 5);
      controller.abort("enough");
      await expect(reading).rejects.toBe("enough");
      await later(undefined, 5);
      expect(returned.toSorted()).toEqual(["first", "second"]);
    });

    test("concurrent 3 in unordered: the read rejects, and both operators are told to return", async () => {
      const controller = new AbortController();
      const returned: string[] = [];
      const pipeline = Yielded(
        neverAnsweringSource(),
        noting("first", returned),
        noting("second", returned),
        { signal: controller.signal, concurrent: [3, "unordered"] },
      );
      const reading = pipeline.next();
      await later(undefined, 5);
      controller.abort("enough");
      await expect(reading).rejects.toBe("enough");
      await later(undefined, 5);
      expect(returned.toSorted()).toEqual(["first", "second"]);
    });
  });

  describe("while a step that has enough waits for the one above it, which never finishes closing", () => {
    test("one item at a time: the read rejects, and the source is closed though the stuck one never finishes", async () => {
      const controller = new AbortController();
      const returned: string[] = [];
      const { source, log } = tracked(range(Infinity));
      const pipeline = Yielded(
        source,
        noting<number>("stuck", returned, neverCloses),
        Yielded.take(1),
        { signal: controller.signal },
      );
      expect(await pipeline.next()).toEqual({ done: false, value: 1 });
      const end = pipeline.next(); // `take` has enough: it closes what is above it, one after another
      await later(undefined, 5);
      expect(returned).toEqual(["stuck"]);
      expect(log.closed).toBe(false); // the source's turn comes after "stuck", which never finishes
      controller.abort("enough");
      await expect(end).rejects.toBe("enough");
      await later(undefined, 5);
      expect(log.closed).toBe(true);
    });

    test("concurrent 3 in one-per-step: the read rejects, and the source is closed though the stuck one never finishes", async () => {
      const controller = new AbortController();
      const returned: string[] = [];
      const { source, log } = tracked(range(Infinity));
      const pipeline = Yielded(
        source,
        noting<number>("stuck", returned, neverCloses),
        Yielded.take(1),
        { signal: controller.signal, concurrent: [3, "one-per-step"] },
      );
      expect(await pipeline.next()).toEqual({ done: false, value: 1 });
      const end = pipeline.next(); // `take` has enough: it closes what is above it, one after another
      await later(undefined, 5);
      expect(returned).toEqual(["stuck"]);
      expect(log.closed).toBe(false); // the source's turn comes after "stuck", which never finishes
      controller.abort("enough");
      await expect(end).rejects.toBe("enough");
      await later(undefined, 5);
      expect(log.closed).toBe(true);
    });

    test("concurrent 3 in many-per-step: the read rejects, and the source is closed though the stuck one never finishes", async () => {
      const controller = new AbortController();
      const returned: string[] = [];
      const { source, log } = tracked(range(Infinity));
      const pipeline = Yielded(
        source,
        noting<number>("stuck", returned, neverCloses),
        Yielded.take(1),
        { signal: controller.signal, concurrent: 3 },
      );
      expect(await pipeline.next()).toEqual({ done: false, value: 1 });
      const end = pipeline.next(); // `take` has enough: it closes what is above it, one after another
      await later(undefined, 5);
      expect(returned).toEqual(["stuck"]);
      expect(log.closed).toBe(false); // the source's turn comes after "stuck", which never finishes
      controller.abort("enough");
      await expect(end).rejects.toBe("enough");
      await later(undefined, 5);
      expect(log.closed).toBe(true);
    });

    test("concurrent 3 in unordered: the read rejects, and the source is closed though the stuck one never finishes", async () => {
      const controller = new AbortController();
      const returned: string[] = [];
      const { source, log } = tracked(range(Infinity));
      const pipeline = Yielded(
        source,
        noting<number>("stuck", returned, neverCloses),
        Yielded.take(1),
        { signal: controller.signal, concurrent: [3, "unordered"] },
      );
      expect(await pipeline.next()).toEqual({ done: false, value: 1 });
      const end = pipeline.next(); // `take` has enough: it closes what is above it, one after another
      await later(undefined, 5);
      expect(returned).toEqual(["stuck"]);
      expect(log.closed).toBe(false); // the source's turn comes after "stuck", which never finishes
      controller.abort("enough");
      await expect(end).rejects.toBe("enough");
      await later(undefined, 5);
      expect(log.closed).toBe(true);
    });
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

describe("a reader that leaves after an abort leaves without an error, as natively, and the source is closed", () => {
  const abortAndLeave = async (
    items: AsyncIterable<number>,
    controller: AbortController,
  ) => {
    for await (const _item of items) {
      controller.abort(new Error("abort")); // while the reader holds item 1
      break;
    }
    return "left";
  };

  test("natively, an async generator that checks its signal", async () => {
    const controller = new AbortController();
    let closed = false;
    async function* numbers() {
      try {
        for (let n = 1; ; n++) {
          controller.signal.throwIfAborted();
          yield n;
        }
      } finally {
        closed = true;
      }
    }
    await expect(abortAndLeave(numbers(), controller)).resolves.toBe("left");
    expect(closed).toBe(true);
  });

  test("natively, the timer of timers/promises with a signal", async () => {
    const controller = new AbortController();
    const ticks = setInterval(1, 1, { signal: controller.signal });
    await expect(abortAndLeave(ticks, controller)).resolves.toBe("left");
  });

  test("one item at a time", async () => {
    const controller = new AbortController();
    const { source, log } = tracked(range(Infinity));
    const pipeline = Yielded(source, {
      signal: controller.signal,
    });
    await expect(abortAndLeave(pipeline, controller)).resolves.toBe("left");
    expect(log.closed).toBe(true);
  });

  test("with concurrent 3 in one-per-step", async () => {
    const controller = new AbortController();
    const { source, log } = tracked(range(Infinity));
    const pipeline = Yielded(source, {
      signal: controller.signal,
      concurrent: [3, "one-per-step"],
    });
    await expect(abortAndLeave(pipeline, controller)).resolves.toBe("left");
    expect(log.closed).toBe(true);
  });

  test("with concurrent 3 in many-per-step", async () => {
    const controller = new AbortController();
    const { source, log } = tracked(range(Infinity));
    const pipeline = Yielded(source, {
      signal: controller.signal,
      concurrent: 3,
    });
    await expect(abortAndLeave(pipeline, controller)).resolves.toBe("left");
    expect(log.closed).toBe(true);
  });

  test("with concurrent 3 in unordered", async () => {
    const controller = new AbortController();
    const { source, log } = tracked(range(Infinity));
    const pipeline = Yielded(source, {
      signal: controller.signal,
      concurrent: [3, "unordered"],
    });
    await expect(abortAndLeave(pipeline, controller)).resolves.toBe("left");
    expect(log.closed).toBe(true);
  });
});
