import { describe, expect, test, vi } from "vitest";
import { Yielded } from "../../src";
import { delay } from "../utils/delay.ts";

describe("awaited", () => {
  test("Verify awaited only has one value on in execution at a time", async () => {
    let activeCount = 0;
    const counts: number[] = [];
    await Yielded.from([1, 2, 3, 4, 5])
      .tap(() => counts.push(++activeCount))
      .awaited()
      .map((n) => delay(n, 100))
      .tap(() => counts.push(--activeCount))
      .consume();
    expect(counts).toStrictEqual([1, 0, 1, 0, 1, 0, 1, 0, 1, 0]);
  });
});

// #175: a parallel pipeline read in order (for await, awaited(), a second
// parallel(n)) that stops early must still close its source.
describe("stopping a parallel pipeline read in order closes the source", () => {
  function trackedParallel() {
    const state = { closed: false };
    function* source() {
      try {
        for (let i = 0; i < 10; i++) yield i;
      } finally {
        state.closed = true;
      }
    }
    const yielded = Yielded.from(source())
      .parallel(3)
      .map((x) => delay(x, 5));
    return { state, yielded };
  }

  test.each([
    {
      name: "for await, breaking out",
      async run({ yielded }: ReturnType<typeof trackedParallel>) {
        for await (const _ of yielded) break;
      },
    },
    {
      name: "awaited(), then take(2)",
      async run({ yielded }: ReturnType<typeof trackedParallel>) {
        await yielded.awaited().take(2).toArray();
      },
    },
    {
      name: "awaited(), then first()",
      async run({ yielded }: ReturnType<typeof trackedParallel>) {
        await yielded.awaited().first();
      },
    },
    {
      name: "parallel(2), then take(2)",
      async run({ yielded }: ReturnType<typeof trackedParallel>) {
        await yielded.parallel(2).take(2).toArray();
      },
    },
    {
      name: "awaited(), then a callback that throws",
      async run({ yielded }: ReturnType<typeof trackedParallel>) {
        const call = () =>
          yielded
            .awaited()
            .map(() => {
              throw new Error("boom");
            })
            .toArray();
        await expect(call()).rejects.toThrowError("boom");
      },
    },
  ])("$name", async ({ run }) => {
    const pipeline = trackedParallel();
    await run(pipeline);
    await vi.waitFor(() => expect(pipeline.state.closed).toBe(true));
  });
});
