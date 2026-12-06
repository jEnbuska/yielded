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
describe("#295: an async step between the source and flatMap", () => {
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

  test("from(sync, { signal }).awaited().flatMap(inner).map(never)", async () => {
    const t = setup();
    await expectClosedAtAbort(
      t,
      Yielded.from([1, 2, 3], { signal: t.signal })
        .awaited()
        .flatMap(t.inner)
        .map(never)
        .toArray(),
      ["inner 1"],
    );
  });

  test("from(sync, { signal }).flatMap(inner).awaited().map(never)", async () => {
    const t = setup();
    await expectClosedAtAbort(
      t,
      Yielded.from([1, 2, 3], { signal: t.signal })
        .flatMap(t.inner)
        .awaited()
        .map(never)
        .toArray(),
      ["inner 1"],
    );
  });

  test("from(sync, { signal }).parallel(2).flatMap(inner).map(never)", async () => {
    const t = setup();
    await expectClosedAtAbort(
      t,
      Yielded.from([1, 2, 3], { signal: t.signal })
        .parallel(2)
        .flatMap(t.inner)
        .map(never)
        .toArray(),
      ["inner 1", "inner 2"],
    );
  });

  test("from(sync, { signal }).parallel(1).flatMap(inner).map(never).awaited()", async () => {
    const t = setup();
    await expectClosedAtAbort(
      t,
      Yielded.from([1, 2, 3], { signal: t.signal })
        .parallel(1)
        .flatMap(t.inner)
        .map(never)
        .awaited()
        .toArray(),
      ["inner 1"],
    );
  });

  test("from(sync, { signal }).flatMap(inner).parallel(1).map(never)", async () => {
    const t = setup();
    await expectClosedAtAbort(
      t,
      Yielded.from([1, 2, 3], { signal: t.signal })
        .flatMap(t.inner)
        .parallel(1)
        .map(never)
        .toArray(),
      ["inner 1"],
    );
  });

  test("no abort listener is left after the run", async () => {
    const t = setup();
    const result = Yielded.from(t.source(), { signal: t.signal })
      .flatMap(t.inner)
      .map(never)
      .toArray();
    await sleep(5);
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

// #347: a for await loop over a pipeline ends as it does over its source
// alone: a break, or an error in its body, closes the source, and an error the
// source's finally throws reaches the loop the same way.
describe("#347: for await over a pipeline closes it as over its source", () => {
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
      await sleep(1);
      // eslint-disable-next-line no-unsafe-finally
      throw new Error("finally broke");
    }
  }
  const loops: Record<
    string,
    (iterable: AsyncIterable<number>) => Promise<void>
  > = {
    break: async (iterable) => {
      for await (const _ of iterable) break;
    },
    "an error in the body": async (iterable) => {
      for await (const _ of iterable) throw new Error("body");
    },
    "to the end": async (iterable) => {
      for await (const _ of iterable);
    },
  };
  const sources: Record<
    string,
    [
      source: () => Iterable<number> | AsyncIterable<number>,
      pipelines: Record<string, () => AsyncIterable<number>>,
    ]
  > = {
    "sync source": [
      breaking,
      {
        "awaited()": () => Yielded.from(breaking()).awaited(),
        "awaited().map()": () =>
          Yielded.from(breaking())
            .awaited()
            .map((n) => n),
        "parallel(2)": () => Yielded.from(breaking()).parallel(2),
        "parallel(2).map()": () =>
          Yielded.from(breaking())
            .parallel(2)
            .map((n) => n),
      },
    ],
    "async source": [
      breakingAsync,
      {
        "from()": () => Yielded.from(breakingAsync()),
        "map()": () => Yielded.from(breakingAsync()).map((n) => n),
        "parallel(2)": () => Yielded.from(breakingAsync()).parallel(2),
        "parallel(2).map()": () =>
          Yielded.from(breakingAsync())
            .parallel(2)
            .map((n) => n),
      },
    ],
  };
  for (const [sourceName, [source, pipelines]] of Object.entries(sources)) {
    for (const [loopName, loop] of Object.entries(loops)) {
      for (const [name, pipeline] of Object.entries(pipelines)) {
        test(`${sourceName} › ${name} › ${loopName}`, async () => {
          const expected = await settleOf(() =>
            loop(source() as AsyncIterable<number>),
          );
          expect(await settleOf(() => loop(pipeline()))).toStrictEqual(
            expected,
          );
        });
      }
    }
  }

  // As over its source, the loop ends once the source has closed, also when
  // the user's signal aborted in the loop's body.
  function* closing(log: string[]) {
    try {
      yield* [1, 2, 3];
    } finally {
      log.push("closed");
    }
  }
  async function* closingAsync(log: string[]) {
    try {
      yield* [1, 2, 3];
    } finally {
      await sleep(1);
      log.push("closed");
    }
  }
  const closingPipelines: Record<
    string,
    (log: string[], signal: AbortSignal) => AsyncIterable<number>
  > = {
    "sync source › awaited()": (log, signal) =>
      Yielded.from(closing(log), { signal }).awaited(),
    "sync source › parallel(2)": (log, signal) =>
      Yielded.from(closing(log), { signal }).parallel(2),
    "async source › from()": (log, signal) =>
      Yielded.from(closingAsync(log), { signal }),
    "async source › parallel(2)": (log, signal) =>
      Yielded.from(closingAsync(log), { signal }).parallel(2),
  };
  for (const [name, pipeline] of Object.entries(closingPipelines)) {
    for (const abort of [false, true]) {
      const when = abort ? "after the user's abort" : "without an abort";
      test(`${name} › a break ${when} ends once the source has closed`, async () => {
        const log: string[] = [];
        const controller = new AbortController();
        const outcome = await settleOf(async () => {
          for await (const _ of pipeline(log, controller.signal)) {
            if (abort) controller.abort();
            break;
          }
          log.push("ended");
        });
        expect(outcome).toStrictEqual({ value: undefined, unhandled: 0 });
        expect(log).toStrictEqual(["closed", "ended"]);
      });
    }
  }

  test("for...of over a sync pipeline throws it at a break, as over its source", () => {
    const loop = (iterable: Iterable<number>) => () => {
      for (const _ of iterable) break;
    };
    expect(loop(breaking())).toThrow(new Error("finally broke"));
    expect(loop(Yielded.from(breaking()))).toThrow(new Error("finally broke"));
  });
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

// The steps after a parallel take still get the items it let through: it
// closes only the steps before it. Checked by #295's session on the design.
describe("a parallel take mid-pipeline closes only the steps before it", () => {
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
});

// An early stop in the parallel flow waits for the source to close, so that
// an error from its finally reaches the caller (#304), but not behind a read
// that never settles: an async generator closes only once its reads do.
describe("an early parallel stop doesn't wait on a read that never settles", () => {
  async function* hangsAfterOne() {
    yield 1;
    await never();
  }
  const pipelines: Record<string, () => Promise<unknown>> = {
    "first()": () => Yielded.from(hangsAfterOne()).parallel(2).first(),
    "find()": () =>
      Yielded.from(hangsAfterOne())
        .parallel(2)
        .find((n) => n === 1),
    "some()": () =>
      Yielded.from(hangsAfterOne())
        .parallel(2)
        .some((n) => n === 1),
    "take(1)": () =>
      Yielded.from(hangsAfterOne()).parallel(2).take(1).toArray(),
  };
  const expected: Record<string, unknown> = {
    "first()": 1,
    "find()": 1,
    "some()": true,
    "take(1)": [1],
  };
  for (const [name, run] of Object.entries(pipelines)) {
    test(`parallel(2).${name}`, async () => {
      expect(await run()).toStrictEqual(expected[name]);
    });
  }
});
