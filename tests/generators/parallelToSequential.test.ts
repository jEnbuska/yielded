import { describe, expect, test } from "vitest";
import { Yielded } from "../../src/index.ts";

// Switching a parallel pipeline back to a sequential one: `for await`,
// `.awaited()` and `.parallel(n)…parallel(m)`.

const boom = (): number => {
  throw new Error("boom");
};

function* throwingSource() {
  yield 1;
  throw new Error("source");
}

describe("parallel to sequential: errors (#174)", () => {
  test("awaited() rejects with a callback's error", async () => {
    await expect(
      Yielded.from([1, 2, 3]).parallel(2).map(boom).awaited().toArray(),
    ).rejects.toThrow("boom");
  });

  test("parallel(m) rejects with a callback's error", async () => {
    await expect(
      Yielded.from([1, 2, 3]).parallel(2).map(boom).parallel(3).toArray(),
    ).rejects.toThrow("boom");
  });

  test("for await rejects with a callback's error", async () => {
    const loop = async () => {
      for await (const _ of Yielded.from([1, 2, 3]).parallel(2).map(boom)) {
        // empty
      }
    };
    await expect(loop()).rejects.toThrow("boom");
  });

  test("awaited() rejects with the source's error", async () => {
    await expect(
      Yielded.from(throwingSource()).parallel(2).awaited().toArray(),
    ).rejects.toThrow("source");
  });
});
