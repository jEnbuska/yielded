import { describe, expect, test } from "vitest";
import { Yielded } from "../../src/index.ts";
import { ParallelGenerator } from "../../src/flows/parallel/ParallelGenerator.ts";
import { PipelineController } from "../../src/pipeline/PipelineSignal.ts";
import { untilAborted } from "../../src/operators/utils/untilAborted.ts";
import { untilAbortedAsync } from "../../src/operators/utils/untilAbortedAsync.ts";
import { MockIYieldedParallelGenerator } from "../utils/MockGenerators.ts";

// #364: every `return()` gives a new done result, as a native generator's
// does, so changing the result one pipeline gave changes no other's.

/** A pipeline signal with no `AbortSignal` and no source to close. */
const pipelineSignal = () => new PipelineController(undefined, () => {});

async function* asyncValues(...values: number[]) {
  yield* values;
}

/**
 * Each makes something new that `return()` is called on, and gives the done
 * result it returned: a pipeline in each flow, through the public API, and
 * the parallel flow's generator and the operators' input wrappers, which the
 * public API doesn't hand out.
 */
const returnOf: Record<string, () => unknown> = {
  // With no steps over an array, a pipeline has no `return()`, as
  // `Iterator.from([1, 2])` has none (#411).
  "a sync pipeline": () =>
    Yielded.from([1, 2])
      .map((n) => n)
      .return?.(),
  "a pipeline over an async source": () =>
    Yielded.from(asyncValues(1, 2)).return(),
  "the parallel flow's generator": () =>
    ParallelGenerator.create({
      signal: pipelineSignal(),
      name: "_test",
      generator: MockIYieldedParallelGenerator([1, 2]),
      parallelCount: 2,
      async *onNext(value: number) {
        yield value;
      },
    }).return?.(),
  "an operator's sync input": () =>
    untilAborted([1, 2], pipelineSignal())[Symbol.iterator]().return?.(),
  "an operator's async input": () => {
    const input = untilAbortedAsync(asyncValues(1, 2), pipelineSignal());
    return input[Symbol.asyncIterator]().return?.();
  },
};

describe("the done result of return()", () => {
  describe.each(Object.entries(returnOf))("of %s", (_name, run) => {
    test("is a new object on every call", async () => {
      const first = await run();
      const second = await run();
      expect(first).toStrictEqual({ done: true, value: undefined });
      expect(second).not.toBe(first);
    });

    test("changing one leaves the next one as it was", async () => {
      const result = (await run()) as { value: unknown };
      result.value = "changed";
      expect(await run()).toStrictEqual({ done: true, value: undefined });
    });
  });
});
