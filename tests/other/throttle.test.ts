import { describe, expect, test } from "vitest";
import { throttle } from "../../src/general/utils/parallel.ts";
import { delay } from "../utils/delay.ts";
describe("throttle", () => {
  // Counts the calls in flight rather than timing them: timers and
  // Date.now() use different clocks, so a 100 ms timer can measure as 99 ms.
  test("throttle limits concurrent calls", async () => {
    let active = 0;
    let maxActive = 0;
    const throttled = throttle(1, async (value: number) => {
      active++;
      maxActive = Math.max(maxActive, active);
      const result = await delay(value, 20);
      active--;
      return result;
    });

    const results = await Promise.all([
      throttled(1),
      throttled(2),
      throttled(3),
    ]);
    expect(results).toEqual([1, 2, 3]);
    expect(maxActive).toBe(1);
  });
});
