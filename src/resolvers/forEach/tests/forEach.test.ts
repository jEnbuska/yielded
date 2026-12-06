import { describe, expect, test } from "vitest";
import { Yielded } from "../../../index.ts";
import { createTestSets } from "../../../../tests/utils/createTestSets.ts";

function createTrackedSource(count: number) {
  const state = { pulled: [] as number[], closed: false };
  function* source() {
    try {
      for (let i = 1; i <= count; i++) {
        state.pulled.push(i);
        yield i;
      }
    } finally {
      state.closed = true;
    }
  }
  return { state, source };
}

const trackedFlows = [
  { mode: "sync", create: (it: Iterable<number>) => Yielded.from(it) },
  {
    mode: "async",
    create: (it: Iterable<number>) => Yielded.from(it).awaited(),
  },
  {
    mode: "parallel(1)",
    create: (it: Iterable<number>) => Yielded.from(it).parallel(1),
  },
] as const;

describe("forEach", () => {
  describe("calls the callback with each item and its index", () => {
    createTestSets([10, 20, 30]).modes.forEach(({ yielded, mode }) => {
      test(mode, async () => {
        const calls: [number, number][] = [];
        await yielded.forEach((next, index) => {
          calls.push([next, index]);
        });
        expect(calls.map(([next]) => next).toSorted()).toStrictEqual([
          10, 20, 30,
        ]);
        expect(calls.map(([, index]) => index).toSorted()).toStrictEqual([
          0, 1, 2,
        ]);
      });
    });
  });

  describe("ignores the callback's return value, like Iterator.prototype.forEach", () => {
    createTestSets([1, 2, 3]).modes.forEach(({ yielded, mode }) => {
      test(mode, async () => {
        // The callbacks' Promises settle only once the test releases them, so
        // none can have finished when forEach resolves, however slow the run.
        const release = Promise.withResolvers<void>();
        const finished: number[] = [];
        const returned: Promise<void>[] = [];
        let settled: PromiseSettledResult<void>[];
        try {
          const result = await yielded.forEach((next) => {
            const promise = (async () => {
              await release.promise;
              finished.push(next);
              if (next === 2) throw new Error("boom");
            })();
            returned.push(promise);
            return promise;
          });
          // Resolved without awaiting the returned Promises, and without
          // rejecting with the error of the one that rejects.
          expect(result).toBeUndefined();
          expect(finished).toStrictEqual([]);
        } finally {
          // Settled even when an assertion above fails, so the "boom"
          // rejection is never left unhandled.
          release.resolve();
          settled = await Promise.allSettled(returned);
        }
        expect(finished.toSorted()).toStrictEqual([1, 2, 3]);
        expect(settled.filter((it) => it.status === "rejected")).toHaveLength(
          1,
        );
      });
    });
  });

  describe("throws or rejects with the error of a callback that throws", () => {
    createTestSets([1, 2, 3]).modes.forEach(({ yielded, mode }) => {
      test(mode, async () => {
        const call = async () =>
          yielded.forEach((next) => {
            if (next === 2) throw new Error("boom");
          });
        await expect(call()).rejects.toThrowError("boom");
      });
    });
  });

  describe("stops reading and closes the source when the callback throws", () => {
    trackedFlows.forEach(({ mode, create }) => {
      test(mode, async () => {
        const { state, source } = createTrackedSource(10);
        const call = async () =>
          create(source()).forEach((next) => {
            if (next === 2) throw new Error("boom");
          });
        await expect(call()).rejects.toThrowError("boom");
        expect(state.pulled).toStrictEqual([1, 2]);
        expect(state.closed).toBe(true);
      });
    });
  });
});
