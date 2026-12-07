import { describe, expect, test } from "vitest";
import { Yielded } from "../../src";
import { createTestSets } from "../utils/createTestSets.ts";
import { flows, fromFlow } from "../utils/flows.ts";
import { tracked } from "../utils/inputs.ts";
import { ignoreError } from "../../src/utils/ignoreError.ts";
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

/** A Promise of what `run` returns, which rejects if `run` throws. */
const settle = async (run: () => unknown) => run();

// Any value can be thrown, and a falsy one is as much an error as any other.
// It reaches the caller, and the step it came through is done: a later
// resolver gets what sync gives, `[]` (#397).
describe.each(flows)("an error, %s", (flow) => {
  const failing = {
    "a callback": (error: unknown) =>
      fromFlow(flow, [1, 2, 3]).map((n) => {
        if (n === 2) throw error;
        return n;
      }),
    "the source": (error: unknown) =>
      fromFlow(flow, tracked([1, 2, 3], { throwOnRead: 2, error }).sync()),
  };

  describe.each(Object.entries(failing))("from %s", (_, failingPipeline) => {
    describe.each([new Error("boom"), undefined, null, 0, "", false])(
      "that is %o",
      (error) => {
        test("reaches the resolver", async () => {
          const pipeline = failingPipeline(error);
          await expect(settle(() => pipeline.toArray())).rejects.toBe(error);
        });

        test("reaches a for await loop", async () => {
          const read = async () => {
            for await (const _ of failingPipeline(error));
          };
          await expect(read()).rejects.toBe(error);
        });

        test("leaves a second resolver []", async () => {
          const pipeline = failingPipeline(error);
          await settle(() => pipeline.toArray()).catch(ignoreError);
          expect(await pipeline.toArray()).toStrictEqual([]);
        });
      },
    );
  });
});
