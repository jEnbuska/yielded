import { describe, expect, test } from "vitest";
import { Yielded } from "../../../index.ts";
import {
  expectResult,
  flows,
  fromFlow,
} from "../../../../tests/utils/flows.ts";

describe("toReversed", () => {
  describe.each(flows)("%s", (flow) => {
    test("returns the items in reverse order", async () => {
      expectResult(
        flow,
        await fromFlow(flow, [3, 1, 2]).toReversed(),
        [2, 1, 3],
      );
    });

    test("returns an empty array for an empty source", async () => {
      expect(await fromFlow(flow, []).toReversed()).toStrictEqual([]);
    });
  });

  // #317: what the removed reversed() operator did is a new pipeline over
  // toReversed()'s result
  test("a new pipeline carries on from its result", () => {
    const reversed = Yielded.from([1, 2, 3, 4]).toReversed();
    expect(
      Yielded.from(reversed)
        .map((n) => n * 10)
        .toArray(),
    ).toStrictEqual([40, 30, 20, 10]);
  });
});
