import { getEventListeners } from "node:events";
import { describe, expect, test } from "vitest";
import { Yielded } from "../src/index.ts";

// #411: a sync pipeline stops as the native Iterator helpers do. A stop calls
// `return()` down the chain, on what it read, and nothing more: the steps it
// went through are done afterwards, and the source is closed only if it has a
// `return()`. The iterators of arrays, Sets and strings have none, so a later
// read gets what the stop left. Each test runs one chain over `Iterator.from`
// and the same chain over `Yielded.from`, and checks both.

/** A generator over 1, 2, 3 that logs its `finally`. */
function* counting(log: string[]) {
  try {
    yield* [1, 2, 3];
  } finally {
    log.push("finally");
  }
}

/** A plain iterator over 1, 2, 3 that counts the calls to its `return()`. */
function countingReturns() {
  let index = 0;
  const iterator = {
    returns: 0,
    next: () =>
      index < 3
        ? { value: ++index, done: false as const }
        : { value: undefined, done: true as const },
    return() {
      iterator.returns++;
      index = 3;
      return { value: undefined, done: true as const };
    },
  };
  return iterator;
}

describe("#411: a sync stop closes only what it read, as native does", () => {
  test("find() leaves the rest of an array to the next read", () => {
    const native = Iterator.from([1, 2, 3]);
    expect(native.find((n) => n === 1)).toBe(1);
    expect(native.toArray()).toEqual([2, 3]);

    const yielded = Yielded.from([1, 2, 3]);
    expect(yielded.find((n) => n === 1)).toBe(1);
    expect(yielded.toArray()).toEqual([2, 3]);
  });

  test("every other early stop leaves the rest of an array too", () => {
    const native = Iterator.from([1, 2, 3, 4, 5, 6, 7]);
    expect(native.some((n) => n === 1)).toBe(true);
    expect(native.every((n) => n === 3)).toBe(false);
    expect(native.find(() => true)).toBe(3); // Yielded's first()
    expect(native.take(1).toArray()).toEqual([4]);
    for (const n of native) {
      expect(n).toBe(5);
      break;
    }
    expect(native.toArray()).toEqual([6, 7]);

    const yielded = Yielded.from([1, 2, 3, 4, 5, 6, 7]);
    expect(yielded.some((n) => n === 1)).toBe(true);
    expect(yielded.every((n) => n === 3)).toBe(false);
    expect(yielded.first()).toBe(3);
    expect(yielded.take(1).toArray()).toEqual([4]);
    for (const n of yielded) {
      expect(n).toBe(5);
      break;
    }
    expect(yielded.toArray()).toEqual([6, 7]);
  });

  test("a Set and a string keep their rest as an array does", () => {
    const nativeSet = Iterator.from(new Set([1, 2, 3]));
    expect(nativeSet.find((n) => n === 1)).toBe(1);
    expect(nativeSet.toArray()).toEqual([2, 3]);
    const nativeString = Iterator.from("abc");
    expect(nativeString.find((c) => c === "a")).toBe("a");
    expect(nativeString.toArray()).toEqual(["b", "c"]);

    const yieldedSet = Yielded.from(new Set([1, 2, 3]));
    expect(yieldedSet.find((n) => n === 1)).toBe(1);
    expect(yieldedSet.toArray()).toEqual([2, 3]);
    const yieldedString = Yielded.from("abc");
    expect(yieldedString.find((c) => c === "a")).toBe("a");
    expect(yieldedString.toArray()).toEqual(["b", "c"]);
  });

  test("a stop through a step leaves the step done and the rest in the source", () => {
    const native = Iterator.from([1, 2, 3]);
    const nativeMapped = native.map((n) => n * 10);
    expect(nativeMapped.find((n) => n === 10)).toBe(10);
    expect(nativeMapped.toArray()).toEqual([]);
    expect(native.toArray()).toEqual([2, 3]);

    const yielded = Yielded.from([1, 2, 3]);
    const yieldedMapped = yielded.map((n) => n * 10);
    expect(yieldedMapped.find((n) => n === 10)).toBe(10);
    expect(yieldedMapped.toArray()).toEqual([]);
    expect(yielded.toArray()).toEqual([2, 3]);
  });

  test("a callback that throws leaves the rest of an array", () => {
    const fail = () => {
      throw new Error("callback");
    };

    const native = Iterator.from([1, 2, 3]);
    expect(() => native.find(fail)).toThrow("callback");
    expect(native.toArray()).toEqual([2, 3]);

    const yielded = Yielded.from([1, 2, 3]);
    expect(() => yielded.find(fail)).toThrow("callback");
    expect(yielded.toArray()).toEqual([2, 3]);
  });

  test("return() by hand on a pipeline with no steps leaves an array's rest", () => {
    // `Iterator.from` gives the array's own iterator, which has no `return()`.
    const native = Iterator.from([1, 2, 3]);
    expect(native.next()).toEqual({ value: 1, done: false });
    expect(native.return).toBeUndefined();
    expect(native.toArray()).toEqual([2, 3]);

    const yielded = Yielded.from([1, 2, 3]);
    expect(yielded.next()).toEqual({ value: 1, done: false });
    expect(yielded.return()).toEqual({ value: undefined, done: true });
    expect(yielded.toArray()).toEqual([2, 3]);
  });

  test("using a step leaves the rest of an array in the pipeline it's built on", () => {
    // At the end of its block, `using` calls `return()`
    // (`Iterator.prototype[Symbol.dispose]`, which Node 22 doesn't have yet).
    const native = Iterator.from([1, 2, 3]);
    const nativeMapped = native.map((n) => n * 10);
    expect(nativeMapped.next()).toEqual({ value: 10, done: false });
    nativeMapped.return?.();
    expect(native.toArray()).toEqual([2, 3]);

    const yielded = Yielded.from([1, 2, 3]);
    {
      using yieldedMapped = yielded.map((n) => n * 10);
      expect(yieldedMapped.next()).toEqual({ value: 10, done: false });
    }
    expect(yielded.toArray()).toEqual([2, 3]);
  });

  test("a generator is closed by the stop: its finally runs and nothing is left", () => {
    const nativeLog: string[] = [];
    const native = Iterator.from(counting(nativeLog));
    expect(native.map((n) => n * 10).find((n) => n === 10)).toBe(10);
    expect(nativeLog).toEqual(["finally"]);
    expect(native.toArray()).toEqual([]);

    const yieldedLog: string[] = [];
    const yielded = Yielded.from(counting(yieldedLog));
    expect(yielded.map((n) => n * 10).find((n) => n === 10)).toBe(10);
    expect(yieldedLog).toEqual(["finally"]);
    expect(yielded.toArray()).toEqual([]);
  });

  test("an early stop calls the source's return() once, and a run to the end never", () => {
    const nativeStopped = countingReturns();
    expect(Iterator.from(nativeStopped).find(() => true)).toBe(1);
    expect(nativeStopped.returns).toBe(1);
    const nativeRead = countingReturns();
    expect(Iterator.from(nativeRead).toArray()).toEqual([1, 2, 3]);
    expect(nativeRead.returns).toBe(0);

    const yieldedStopped = countingReturns();
    expect(Yielded.from(yieldedStopped).first()).toBe(1);
    expect(yieldedStopped.returns).toBe(1);
    const yieldedRead = countingReturns();
    expect(Yielded.from(yieldedRead).toArray()).toEqual([1, 2, 3]);
    expect(yieldedRead.returns).toBe(0);
  });

  test("a sync run leaves no listener on the user's AbortSignal", () => {
    const { signal } = new AbortController();
    const yielded = Yielded.from([1, 2, 3], { signal });
    expect(yielded.find((n) => n === 1)).toBe(1);
    expect(yielded.map((n) => n * 10).toArray()).toEqual([20, 30]);
    expect(getEventListeners(signal, "abort")).toEqual([]);
  });
});
