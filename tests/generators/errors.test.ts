import { describe, expect, test } from "vitest";
import { Yielded } from "../../src";
import { createTestSets } from "../utils/createTestSets.ts";
describe("errors", () => {
  describe("should throw error to the callee of last generator middleware", () => {
    createTestSets([1]).modes.forEach(({ mode, yielded }) => {
      test(mode, { timeout: 500 }, async () => {
        async function apply() {
          return yielded
            .tap(() => {
              throw new Error("test error 2");
            })
            .toArray();
        }
        await expect(apply()).rejects.toThrowError("test error");
      });
    });
  });

  describe("should throw error to the callee of second last generator middleware", () => {
    createTestSets([1, 2, 3]).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        async function apply() {
          return yielded
            .tap(() => {
              throw new Error("test error");
            })
            .map((it) => it * 2)
            .toArray();
        }
        await expect(apply()).rejects.toThrowError("test error");
      });
    });
  });

  describe("should throw error to source throws error", () => {
    test("sync", () => {
      function* generator() {
        yield 1;
        throw new Error("test error");
      }
      expect(
        () =>
          Yielded.from(generator())
            .tap(() => {})
            .toArray() satisfies number[],
      ).toThrowError("test error");
    });
    async function* asyncGenerator() {
      yield 1;
      throw new Error("test error");
    }
    test("async", async () => {
      async function apply() {
        return Yielded.from(asyncGenerator())
          .tap(() => {})
          .toArray() satisfies Promise<number[]>;
      }
      await expect(apply()).rejects.toThrowError("test error");
    });
    test("parallel", async () => {
      async function apply() {
        return Yielded.from(asyncGenerator())
          .parallel(2)
          .tap(() => {})
          .toArray() satisfies Promise<number[]>;
      }
      await expect(apply()).rejects.toThrowError("test error");
    });
  });
});

/** What a run gives: `{ value }`, or `{ error }` with what it threw. */
async function outcome(run: () => unknown) {
  try {
    return { value: await run() };
  } catch (error) {
    return { error };
  }
}

/** What two resolvers in a row give on the same pipeline. */
const twoRuns = async (pipeline: { toArray(): unknown }) => [
  await outcome(() => pipeline.toArray()),
  await outcome(() => pipeline.toArray()),
];

const throwsUndefinedOn2 = (n: number) => {
  if (n === 2) throw undefined;
  return n;
};

const boom = new Error("boom");

const throwsBoomOn2 = (n: number) => {
  if (n === 2) throw boom;
  return n;
};

/** Gives 1, then its `next()` throws `error`. */
function* oneThenThrows(error: unknown) {
  yield 1;
  throw error;
}

// #397: each test runs one chain in the sync flow, then the same chain after
// `awaited()` and after `parallel(2)`, and expects both to give what sync
// gives. Any value can be thrown, so a falsy one is as much an error as any
// other, and a step that threw is done.
describe("async and parallel against sync, after an error (#397)", () => {
  test("a map whose callback throws undefined rejects with undefined", async () => {
    const sync = await outcome(() =>
      Yielded.from([1, 2, 3]).map(throwsUndefinedOn2).toArray(),
    );
    const async = await outcome(() =>
      Yielded.from([1, 2, 3]).awaited().map(throwsUndefinedOn2).toArray(),
    );
    const parallel = await outcome(() =>
      Yielded.from([1, 2, 3]).parallel(2).map(throwsUndefinedOn2).toArray(),
    );
    expect({ async, parallel }).toStrictEqual({ async: sync, parallel: sync });
  });

  test.each([null, 0, "", false])(
    "a map whose callback throws %o rejects with it",
    async (error) => {
      const throwsOn2 = (n: number) => {
        if (n === 2) throw error;
        return n;
      };
      const sync = await outcome(() =>
        Yielded.from([1, 2, 3]).map(throwsOn2).toArray(),
      );
      const async = await outcome(() =>
        Yielded.from([1, 2, 3]).awaited().map(throwsOn2).toArray(),
      );
      const parallel = await outcome(() =>
        Yielded.from([1, 2, 3]).parallel(2).map(throwsOn2).toArray(),
      );
      expect({ async, parallel }).toStrictEqual({
        async: sync,
        parallel: sync,
      });
    },
  );

  test("a source whose next() throws undefined rejects with undefined", async () => {
    const sync = await outcome(() =>
      Yielded.from(oneThenThrows(undefined)).toArray(),
    );
    const async = await outcome(() =>
      Yielded.from(oneThenThrows(undefined)).awaited().toArray(),
    );
    const parallel = await outcome(() =>
      Yielded.from(oneThenThrows(undefined)).parallel(2).toArray(),
    );
    expect({ async, parallel }).toStrictEqual({ async: sync, parallel: sync });
  });

  test("a loop over a map whose callback throws undefined throws undefined", async () => {
    const sync = await outcome(() => {
      for (const _ of Yielded.from([1, 2, 3]).map(throwsUndefinedOn2));
    });
    const async = await outcome(async () => {
      const pipeline = Yielded.from([1, 2, 3])
        .awaited()
        .map(throwsUndefinedOn2);
      for await (const _ of pipeline);
    });
    const parallel = await outcome(async () => {
      const pipeline = Yielded.from([1, 2, 3])
        .parallel(2)
        .map(throwsUndefinedOn2);
      for await (const _ of pipeline);
    });
    expect({ async, parallel }).toStrictEqual({ async: sync, parallel: sync });
  });

  test("a second resolver after a callback threw gets []", async () => {
    const sync = await twoRuns(Yielded.from([1, 2, 3]).map(throwsBoomOn2));
    const async = await twoRuns(
      Yielded.from([1, 2, 3]).awaited().map(throwsBoomOn2),
    );
    const parallel = await twoRuns(
      Yielded.from([1, 2, 3]).parallel(2).map(throwsBoomOn2),
    );
    expect({ async, parallel }).toStrictEqual({ async: sync, parallel: sync });
  });

  test("a second resolver after the source threw gets []", async () => {
    const sync = await twoRuns(Yielded.from(oneThenThrows(boom)));
    const async = await twoRuns(Yielded.from(oneThenThrows(boom)).awaited());
    const parallel = await twoRuns(
      Yielded.from(oneThenThrows(boom)).parallel(2),
    );
    expect({ async, parallel }).toStrictEqual({ async: sync, parallel: sync });
  });
});
