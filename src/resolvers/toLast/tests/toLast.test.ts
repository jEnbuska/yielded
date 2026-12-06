import { describe, expect, test } from "vitest";
import { flows, fromFlow } from "../../../../tests/utils/flows.ts";
import { tracked } from "../../../../tests/utils/inputs.ts";
import { describeResolver } from "../../../../tests/utils/resolvers.ts";

// toLast's own behaviour (tests/CLAUDE.md). What every resolver does, and
// its wiring in each flow, is in tests/contracts/. How each flow converts
// and rejects the count is in tests/generators/countArguments.test.ts.

const eleven = Array.from({ length: 11 }, (_, i) => i);

describeResolver("toLast", {
  "returns the last count items, oldest first": {
    input: [1, 2, 3, 4, 5],
    args: [2],
    expected: [4, 5],
  },
  "returns the last item for a count of 1": {
    input: [1, 2, 3],
    args: [1],
    expected: [3],
  },
  "returns every item when the count equals their number": {
    input: [1, 2, 3],
    args: [3],
    expected: [1, 2, 3],
  },
  "returns every item when there are fewer than count": {
    input: [1, 2],
    args: [5],
    expected: [1, 2],
  },
  "returns every item for a count of Infinity": {
    input: [1, 2, 3],
    args: [Infinity],
    expected: [1, 2, 3],
  },
  "returns [] for a count of 0": {
    input: [1, 2, 3],
    args: [0],
    expected: [],
  },
  "returns [] from an empty input": {
    input: [],
    args: [3],
    expected: [],
  },
  // 3 doesn't divide 11, so the oldest item ends up in the middle of the
  // ring buffer, which toLast has to put back in order.
  "returns them in order after the buffer wraps several times": {
    input: eleven,
    args: [3],
    expected: [8, 9, 10],
  },
});

describe("toLast in a pipeline", () => {
  describe.each(flows)("%s", (flow) => {
    test("returns the right items for every count from 1 to 12", async () => {
      for (let count = 1; count <= 12; count++) {
        const result = await fromFlow(flow, eleven).toLast(count);
        // The parallel flow gives them in the order they finish.
        const ordered =
          flow === "parallel" ? result.toSorted((a, b) => a - b) : result;
        expect(ordered).toStrictEqual(eleven.slice(-count));
      }
    });

    test("toLast(0) closes the source without reading it", async () => {
      const input = tracked([1, 2, 3]);
      const source = input.sync();
      expect(await fromFlow(flow, source).toLast(0)).toStrictEqual([]);
      expect(input.log.reads).toBe(0);
      // A generator closed before it started has nothing left to give.
      expect(source.next()).toStrictEqual({ done: true, value: undefined });
      expect(input.log.reads).toBe(0);
    });
  });
});
