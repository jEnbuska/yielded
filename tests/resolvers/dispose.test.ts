import { describe, expect, test } from "vitest";
import { Yielded } from "../../src/index.ts";

describe("dispose", () => {
  function createSources() {
    const log: string[] = [];
    return {
      log,
      *sync() {
        try {
          yield 1;
          yield 2;
        } finally {
          log.push("finally");
        }
      },
      async *async() {
        try {
          yield 1;
          yield 2;
        } finally {
          log.push("finally");
        }
      },
    };
  }

  test("sync: Symbol.dispose closes the source", () => {
    const { log, sync } = createSources();
    const yielded = Yielded.from(sync()).map((x) => x);
    expect(yielded.next()).toStrictEqual({ done: false, value: 1 });
    yielded[Symbol.dispose]();
    expect(log).toStrictEqual(["finally"]);
    expect(yielded.next()).toStrictEqual({ done: true, value: undefined });
  });

  test("sync: using closes the source", () => {
    const { log, sync } = createSources();
    {
      using yielded = Yielded.from(sync()).map((x) => x);
      yielded.next();
    }
    expect(log).toStrictEqual(["finally"]);
  });

  test("sync: using closes the source through a step that hasn't started", () => {
    const { log, sync } = createSources();
    const source = Yielded.from(sync());
    expect(source.next()).toStrictEqual({ done: false, value: 1 });
    {
      using _yielded = source.map((x) => x);
    }
    expect(log).toStrictEqual(["finally"]);
  });

  test("async source: Symbol.asyncDispose closes the source", async () => {
    const { log, async } = createSources();
    const yielded = Yielded.from(async()).map((x) => x);
    expect(await yielded.next()).toStrictEqual({ done: false, value: 1 });
    await yielded[Symbol.asyncDispose]();
    expect(log).toStrictEqual(["finally"]);
  });

  test("awaited: await using closes the source", async () => {
    const { log, sync } = createSources();
    {
      await using yielded = Yielded.from(sync())
        .awaited()
        .map((x) => x);
      await yielded.next();
    }
    expect(log).toStrictEqual(["finally"]);
  });

  test("async source: await using waits for the source's cleanup through a step that hasn't started", async () => {
    const log: string[] = [];
    async function* slowCleanup() {
      try {
        yield 1;
        yield 2;
      } finally {
        await new Promise((resolve) => setTimeout(resolve, 5));
        log.push("finally");
      }
    }
    const source = Yielded.from(slowCleanup());
    expect(await source.next()).toStrictEqual({ done: false, value: 1 });
    {
      await using _yielded = source.map((x) => x);
    }
    log.push("disposed");
    expect(log).toStrictEqual(["finally", "disposed"]);
  });

  test("awaited: await using closes the sync steps through a step that hasn't started", async () => {
    const { log, sync } = createSources();
    const source = Yielded.from(sync());
    expect(source.next()).toStrictEqual({ done: false, value: 1 });
    {
      await using _yielded = source.awaited();
    }
    expect(log).toStrictEqual(["finally"]);
  });

  test("parallel: await using closes the source", async () => {
    const { log, sync } = createSources();
    {
      await using yielded = Yielded.from(sync())
        .parallel(2)
        .map((x) => x);
      const iterator = yielded[Symbol.asyncIterator]();
      expect(await iterator.next()).toStrictEqual({ done: false, value: 1 });
    }
    expect(log).toStrictEqual(["finally"]);
  });

  test("parallel: Symbol.asyncDispose closes the source", async () => {
    const { log, sync } = createSources();
    const yielded = Yielded.from(sync()).parallel(2);
    const iterator = yielded[Symbol.asyncIterator]();
    expect(await iterator.next()).toStrictEqual({ done: false, value: 1 });
    await yielded[Symbol.asyncDispose]();
    expect(log).toStrictEqual(["finally"]);
  });

  describe("a source that's an iterator itself is closed once", () => {
    function customSource() {
      const state = { returns: 0 };
      let i = 0;
      const next = () =>
        i < 3
          ? { done: false as const, value: ++i }
          : { done: true as const, value: undefined };
      const close = () => {
        state.returns++;
        return { done: true as const, value: undefined };
      };
      return {
        state,
        sync: {
          [Symbol.iterator]() {
            return this;
          },
          next,
          return: close,
        },
        async: {
          [Symbol.asyncIterator]() {
            return this;
          },
          next: async () => next(),
          return: async () => close(),
        },
      };
    }
    const { signal } = new AbortController();

    test("sync, never read", () => {
      const { state, sync } = customSource();
      {
        using _yielded = Yielded.from(sync).map((x) => x);
      }
      expect(state.returns).toBe(1);
    });

    test("sync, return() before the first next()", () => {
      const { state, sync } = customSource();
      const yielded = Yielded.from(sync).map((x) => x);
      expect(yielded.return?.()).toStrictEqual({
        done: true,
        value: undefined,
      });
      expect(state.returns).toBe(1);
    });

    test("sync, return() after next()", () => {
      const { state, sync } = customSource();
      const yielded = Yielded.from(sync).map((x) => x);
      expect(yielded.next()).toStrictEqual({ done: false, value: 1 });
      expect(yielded.return?.()).toStrictEqual({
        done: true,
        value: undefined,
      });
      expect(state.returns).toBe(1);
    });

    test("sync, take(1)", () => {
      const { state, sync } = customSource();
      Yielded.from(sync).take(1).toArray();
      expect(state.returns).toBe(1);
    });

    test("sync, read to the end", () => {
      const { state, sync } = customSource();
      Yielded.from(sync).toArray();
      expect(state.returns).toBe(0);
    });

    test.each([undefined, signal])(
      "sync, then awaited, never read, signal: %s",
      async (signal) => {
        const { state, sync } = customSource();
        {
          await using _yielded = Yielded.from(sync, { signal })
            .map((x) => x)
            .awaited();
        }
        expect(state.returns).toBe(1);
      },
    );

    test.each([undefined, signal])(
      "sync, then parallel, take(1), signal: %s",
      async (signal) => {
        const { state, sync } = customSource();
        await Yielded.from(sync, { signal }).parallel(1).take(1).toArray();
        expect(state.returns).toBe(1);
      },
    );

    test.each([undefined, signal])(
      "async, never read, signal: %s",
      async (signal) => {
        const { state, async } = customSource();
        {
          await using _yielded = Yielded.from(async, { signal }).map((x) => x);
        }
        expect(state.returns).toBe(1);
      },
    );

    test.each([undefined, signal])(
      "async, take(1), signal: %s",
      async (signal) => {
        const { state, async } = customSource();
        await Yielded.from(async, { signal }).take(1).toArray();
        expect(state.returns).toBe(1);
      },
    );
  });
});
