import { getEventListeners } from "node:events";
import { describe, expect, test, vi } from "vitest";
import {
  type IAsyncYielded,
  type IParallelYielded,
  Yielded,
} from "../src/index.ts";
import { sleep } from "./utils/sleep.ts";

// #314's prototype: the reproductions of the open stop bugs the design must
// fix (#295's middle-step cases, #269, #304, #164), next to #296's tests in
// generators/parallel.test.ts. They're here to show which of them the design
// fixes; the implementation tickets move them where tests/CLAUDE.md puts them.

const never = () => new Promise<never>(() => {});

/** Calls `run` and returns what it settled with, and whether a rejection was left unhandled meanwhile. */
async function settleOf(run: () => Promise<unknown>) {
  const unhandled = vi.fn<(reason: unknown) => void>();
  process.on("unhandledRejection", unhandled);
  try {
    const outcome = await run().then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    );
    await sleep(10);
    return { ...outcome, unhandled: unhandled.mock.calls.length };
  } finally {
    process.off("unhandledRejection", unhandled);
  }
}

// #295, from its session's notes: the read under way at the rejection waits
// on an async step between the source and the step that yields several items
// per read, not on the source.
describe("#295: an async step between the source and flatMap or lift", () => {
  type Steps = (
    yielded: IAsyncYielded<number>,
    work: () => void,
  ) => IAsyncYielded<number>;
  const steps: Record<string, Steps> = {
    "map(async), then flatMap": (yielded, work) =>
      yielded
        .map(async (n) => {
          await sleep(20);
          return n;
        })
        .flatMap(function* (n) {
          for (let i = 0; i < 5; i++) {
            work();
            yield n;
          }
        }),
    "filter(async), then lift": (yielded, work) =>
      yielded
        .filter(async () => {
          await sleep(20);
          return true;
        })
        .lift(async function* (generator) {
          for await (const n of generator) {
            for (let i = 0; i < 5; i++) {
              work();
              await sleep(15);
              yield n;
            }
          }
        }),
  };
  const sources: Record<string, () => IAsyncYielded<number>> = {
    "async source": () =>
      Yielded.from(
        (async function* () {
          for (let i = 1; i <= 10; i++) {
            await sleep(5);
            yield i;
          }
        })(),
      ),
    "sync source, awaited()": () =>
      Yielded.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]).awaited(),
  };
  for (const [sourceName, from] of Object.entries(sources)) {
    for (const [name, step] of Object.entries(steps)) {
      for (const count of [1, 4, 8]) {
        test(`${sourceName} › ${name} › parallel(${count})`, async () => {
          let rejected = false;
          let before = 0;
          let after = 0;
          let calls = 0;
          const result = step(from(), () => {
            if (rejected) after++;
            else before++;
          })
            .parallel(count)
            .map(async (n) => {
              const call = ++calls;
              await sleep(40);
              if (call < 3) return n;
              rejected = true;
              throw new Error("boom");
            })
            .toArray();
          await expect(result).rejects.toThrow("boom");
          await sleep(300);
          expect(before).toBeGreaterThan(0);
          expect(after).toBe(0);
        });
      }
    }
  }
});

// #269: an abort closes the steps before a callback that's still running,
// at the abort, not once the callback settles.
describe("#269: an abort closes the steps before a callback that never settles", () => {
  function setup() {
    const controller = new AbortController();
    const closed: string[] = [];
    function* inner(n: number) {
      try {
        yield n;
        yield n;
      } finally {
        closed.push(`inner ${n}`);
      }
    }
    async function* source() {
      for (const n of [1, 2, 3]) {
        await sleep(1);
        yield n;
      }
    }
    return { controller, signal: controller.signal, closed, inner, source };
  }

  async function expectClosedAtAbort(
    { controller, closed }: ReturnType<typeof setup>,
    result: Promise<unknown>,
    expected: string[],
  ) {
    setTimeout(() => controller.abort(), 5);
    const error = await result.catch((reason: unknown) => reason);
    expect(error).toBe(controller.signal.reason);
    await sleep(20);
    expect(closed).toStrictEqual(expected);
  }

  test("from(async, { signal }).flatMap(inner).map(never)", async () => {
    const t = setup();
    await expectClosedAtAbort(
      t,
      Yielded.from(t.source(), { signal: t.signal })
        .flatMap(t.inner)
        .map(never)
        .toArray(),
      ["inner 1"],
    );
  });

  test("from(sync).awaited({ signal }).flatMap(inner).map(never)", async () => {
    const t = setup();
    await expectClosedAtAbort(
      t,
      Yielded.from([1, 2, 3])
        .awaited({ signal: t.signal })
        .flatMap(t.inner)
        .map(never)
        .toArray(),
      ["inner 1"],
    );
  });

  test("from(async, { signal }).lift(middleware).map(never)", async () => {
    const t = setup();
    await expectClosedAtAbort(
      t,
      Yielded.from(t.source(), { signal: t.signal })
        .lift(async function* (generator) {
          try {
            for await (const n of generator) yield n;
          } finally {
            t.closed.push("middleware");
          }
        })
        .map(never)
        .toArray(),
      ["middleware"],
    );
  });

  test("from(sync).flatMap(inner).awaited({ signal }).map(never)", async () => {
    const t = setup();
    await expectClosedAtAbort(
      t,
      Yielded.from([1, 2, 3])
        .flatMap(t.inner)
        .awaited({ signal: t.signal })
        .map(never)
        .toArray(),
      ["inner 1"],
    );
  });

  test("from(sync).parallel(2, { signal }).flatMap(inner).map(never)", async () => {
    const t = setup();
    await expectClosedAtAbort(
      t,
      Yielded.from([1, 2, 3])
        .parallel(2, { signal: t.signal })
        .flatMap(t.inner)
        .map(never)
        .toArray(),
      ["inner 1", "inner 2"],
    );
  });

  test("from(sync).parallel(1, { signal }).flatMap(inner).map(never).awaited()", async () => {
    const t = setup();
    await expectClosedAtAbort(
      t,
      Yielded.from([1, 2, 3])
        .parallel(1, { signal: t.signal })
        .flatMap(t.inner)
        .map(never)
        .awaited()
        .toArray(),
      ["inner 1"],
    );
  });

  test("from(sync).flatMap(inner).parallel(1, { signal }).map(never)", async () => {
    const t = setup();
    await expectClosedAtAbort(
      t,
      Yielded.from([1, 2, 3])
        .flatMap(t.inner)
        .parallel(1, { signal: t.signal })
        .map(never)
        .toArray(),
      ["inner 1"],
    );
  });

  test("one abort listener per run, and none left after it", async () => {
    const t = setup();
    const result = Yielded.from(t.source(), { signal: t.signal })
      .flatMap(t.inner)
      .map(never)
      .toArray();
    await sleep(5);
    expect(getEventListeners(t.signal, "abort").length).toBe(1);
    t.controller.abort();
    await result.catch(() => {});
    expect(getEventListeners(t.signal, "abort")).toStrictEqual([]);
  });
});

// #304: in the parallel flow, an error from the source's finally after an
// early stop reaches the caller, as in the sync and async flows.
describe("#304: an error from the source's finally after an early stop", () => {
  function* breaking() {
    try {
      yield* [1, 2, 3];
    } finally {
      // eslint-disable-next-line no-unsafe-finally
      throw new Error("finally broke");
    }
  }
  async function* breakingAsync() {
    try {
      yield* [1, 2, 3];
    } finally {
      // eslint-disable-next-line no-unsafe-finally
      throw new Error("finally broke");
    }
  }
  const pipelines: Record<string, () => Promise<unknown>> = {
    "async take(1)": () => Yielded.from(breaking()).awaited().take(1).toArray(),
    "parallel(2).first()": () => Yielded.from(breaking()).parallel(2).first(),
    "parallel(2).take(1)": () =>
      Yielded.from(breaking()).parallel(2).take(1).toArray(),
    "parallel(2).find()": () =>
      Yielded.from(breaking())
        .parallel(2)
        .find((n) => n === 1),
    "parallel(2).some()": () =>
      Yielded.from(breaking())
        .parallel(2)
        .some((n) => n === 1),
    "parallel(2).takeWhile()": () =>
      Yielded.from(breaking())
        .parallel(2)
        .takeWhile((n) => n < 2)
        .toArray(),
    "async source, parallel(2).first()": () =>
      Yielded.from(breakingAsync()).parallel(2).first(),
  };
  for (const [name, run] of Object.entries(pipelines)) {
    test(`${name} rejects with it, and leaves nothing unhandled`, async () => {
      const outcome = await settleOf(run);
      expect(outcome).toStrictEqual({
        error: new Error("finally broke"),
        unhandled: 0,
      });
    });
  }
});

// #164: the parallel take stops right after its count-th item.
describe("#164: parallel take(count) reads no item after the count-th", () => {
  function* three() {
    yield 1;
    yield 2;
    throw new Error("item 3");
  }
  test("doesn't throw item 3's error", async () => {
    expect(
      await Yielded.from(three()).parallel(1).take(2).toArray(),
    ).toStrictEqual([1, 2]);
  });

  test("doesn't wait for an item 3 that never comes", async () => {
    async function* hanging() {
      yield 1;
      yield 2;
      await never();
    }
    expect(
      await Yielded.from(hanging()).parallel(1).take(2).toArray(),
    ).toStrictEqual([1, 2]);
  });

  test("doesn't run the mapper for item 3", async () => {
    const seen: number[] = [];
    await Yielded.from([1, 2, 3, 4])
      .parallel(1)
      .map((n) => {
        seen.push(n);
        return n;
      })
      .take(2)
      .toArray();
    expect(seen).toStrictEqual([1, 2]);
  });
});

// Two cases beyond the tickets, which the design covers too: a step waiting
// on a busy step is closed at the abort, and reads asked for at once start
// none after the stop.
describe("a stop reaches every step that isn't running a callback", () => {
  /** A source that counts the reads that start after `signal` aborted. */
  async function* source(
    state: { reads: number; readsAfter: number },
    signal: AbortSignal,
  ) {
    for (let i = 1; i <= 10; i++) {
      if (signal.aborted) state.readsAfter++;
      state.reads++;
      await sleep(5);
      yield i;
    }
  }

  test("an abort closes a step that waits on a callback that never settles", async () => {
    const controller = new AbortController();
    const closed: string[] = [];
    const result = Yielded.from(
      source({ reads: 0, readsAfter: 0 }, controller.signal),
      { signal: controller.signal },
    )
      .map(never)
      .lift(async function* (generator) {
        try {
          for await (const n of generator) yield n;
        } finally {
          closed.push("middleware");
        }
      })
      .toArray();
    setTimeout(() => controller.abort(), 10);
    const error = await result.catch((reason: unknown) => reason);
    expect(error).toBe(controller.signal.reason);
    await sleep(20);
    expect(closed).toStrictEqual(["middleware"]);
  });

  test("a lift middleware reading several items at once starts no read after the stop", async () => {
    const controller = new AbortController();
    const state = { reads: 0, readsAfter: 0 };
    const result = Yielded.from(source(state, controller.signal), {
      signal: controller.signal,
    })
      .lift(async function* (generator) {
        while (true) {
          const reads = await Promise.all([
            generator.next(),
            generator.next(),
            generator.next(),
          ]);
          for (const read of reads) {
            if (read.done) return;
            yield read.value;
          }
        }
      })
      .toArray();
    setTimeout(() => controller.abort(), 7);
    await result.catch(() => {});
    await sleep(50);
    expect(state.reads).toBeGreaterThan(0);
    expect(state.readsAfter).toBe(0);
  });
});

// The steps after a parallel take or takeWhile still get the items it let
// through: its step.stop() stops only the steps before it. Checked by #295's
// session on the design.
describe("a parallel take or takeWhile mid-pipeline stops only the steps before it", () => {
  async function slow(n: number) {
    await sleep(5);
    return n;
  }
  const sources: Record<string, () => IParallelYielded<number>> = {
    "async source": () =>
      Yielded.from(
        (async function* () {
          for (let i = 1; i <= 10; i++) {
            await sleep(1);
            yield i;
          }
        })(),
      ).parallel(4),
    "sync source": () =>
      Yielded.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]).parallel(4),
  };
  for (const [name, from] of Object.entries(sources)) {
    describe(name, () => {
      test("take(2), then a slow parallel map", async () => {
        const result = await from().map(slow).take(2).map(slow).toArray();
        expect(result).toHaveLength(2);
      });

      test("take(2), then awaited() and a slow map", async () => {
        const result = await from()
          .map(slow)
          .take(2)
          .awaited()
          .map(slow)
          .toArray();
        expect(result).toHaveLength(2);
      });

      test("take(2), then a slow async flatMap yielding 3 each", async () => {
        const result = await from()
          .map(slow)
          .take(2)
          .flatMap(async function* (n) {
            for (let i = 0; i < 3; i++) {
              await sleep(2);
              yield n;
            }
          })
          .toArray();
        expect(result).toHaveLength(6);
      });

      test("take(2), then a for await with a slow body", async () => {
        const seen: number[] = [];
        for await (const n of from().map(slow).take(2)) {
          await sleep(5);
          seen.push(n);
        }
        expect(seen).toHaveLength(2);
      });
    });
  }

  test("parallel(1), takeWhile, then a slow map", async () => {
    const result = await Yielded.from([1, 2, 3, 4, 5, 6])
      .parallel(1)
      .map(slow)
      .takeWhile((n) => n < 4)
      .map(slow)
      .toArray();
    expect(result).toStrictEqual([1, 2, 3]);
  });
});
