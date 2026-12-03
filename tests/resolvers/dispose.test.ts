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
});
