import { describe, expect, test, vi } from "vitest";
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

describe("parallel to sequential: stopping early closes the source (#175)", () => {
  const slow = async (n: number): Promise<number> => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    return n;
  };

  function openSource() {
    let closed = false;
    function* source() {
      try {
        for (let i = 0; i < 10; i++) yield i;
      } finally {
        closed = true;
      }
    }
    return { source: source(), isClosed: () => closed };
  }

  test("a break out of for await closes the source", async () => {
    const { source, isClosed } = openSource();
    for await (const _ of Yielded.from(source).parallel(3).map(slow)) break;
    expect(isClosed()).toBe(true);
  });

  test("take(2) after awaited() closes the source", async () => {
    const { source, isClosed } = openSource();
    const items = await Yielded.from(source)
      .parallel(3)
      .map(slow)
      .awaited()
      .take(2)
      .toArray();
    expect(items).toHaveLength(2);
    expect(isClosed()).toBe(true);
  });

  test("first() after awaited() closes the source", async () => {
    const { source, isClosed } = openSource();
    await Yielded.from(source).parallel(3).map(slow).awaited().first();
    expect(isClosed()).toBe(true);
  });

  test("take(2) after parallel(2) on a parallel pipeline closes the source", async () => {
    const { source, isClosed } = openSource();
    const items = await Yielded.from(source)
      .parallel(3)
      .map(slow)
      .parallel(2)
      .take(2)
      .toArray();
    expect(items).toHaveLength(2);
    await vi.waitFor(() => expect(isClosed()).toBe(true), 500); // parallel(2) closes what it reads without waiting for it
  });

  test("a callback that throws after awaited() closes the source", async () => {
    const { source, isClosed } = openSource();
    await expect(
      Yielded.from(source).parallel(3).map(slow).awaited().map(boom).toArray(),
    ).rejects.toThrow("boom");
    expect(isClosed()).toBe(true);
  });

  test("reading to the end still gives every item", async () => {
    const { source, isClosed } = openSource();
    const items = await Yielded.from(source)
      .parallel(3)
      .map(slow)
      .awaited()
      .toArray();
    expect(items.toSorted((a, b) => a - b)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8, 9,
    ]);
    expect(isClosed()).toBe(true);
  });
});
