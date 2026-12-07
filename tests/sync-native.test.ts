import { getEventListeners } from "node:events";
import { describe, expect, test } from "vitest";
import { Yielded } from "../src/index.ts";

// #411: the sync flow against the native Iterator helpers, written out. Each
// test runs one chain over `Iterator.from` and the same chain over
// `Yielded.from`, and checks both. The generated comparisons are in
// `parity/sync-chains.test.ts`, `parity/errors.test.ts` and
// `parity/throw.test.ts`.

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

// A stop calls `return()` down the chain, on what it read, and nothing more:
// the steps it went through are done afterwards, and the source is closed
// only if it has a `return()`. The iterators of arrays, Sets and strings have
// none, so a later read gets what the stop left.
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

/** A generator over 1, 2, 3 that yields `caught <error>` for an error thrown into it. */
function* catching() {
  for (const n of [1, 2, 3]) {
    try {
      yield n;
    } catch (error) {
      yield `caught ${String(error)}`;
    }
  }
}

/** A plain iterator over 1, 2, 3 with `throw()`, that counts its reads. */
function countingReads() {
  let index = 0;
  const iterator = {
    reads: 0,
    next() {
      iterator.reads++;
      return index < 3
        ? { value: ++index, done: false as const }
        : { value: undefined, done: true as const };
    },
    return: () => ({ value: undefined, done: true as const }),
    throw: () => ({ value: undefined, done: true as const }),
  };
  return iterator;
}

// `Iterator.from` returns an iterator that inherits from `Iterator.prototype`
// (an array's, a Set's, a string's, a generator) as it is, and wraps any
// other in an iterator with `next()` and `return()` only. A pipeline with no
// steps is built on it, so it has the same methods; after a step, it has a
// helper's, `next()` and `return()`.
describe("#404 and #411: a pipeline with no steps has the methods of Iterator.from(source)", () => {
  test("over an array, a Set or a string, it has no return(), and a stop leaves the rest", () => {
    const nativeArray = Iterator.from([1, 2, 3]);
    expect(nativeArray.return).toBeUndefined();
    expect(Iterator.from(new Set([1])).return).toBeUndefined();
    expect(Iterator.from("ab").return).toBeUndefined();
    expect(nativeArray.next()).toEqual({ value: 1, done: false });
    expect(nativeArray.toArray()).toEqual([2, 3]);

    const yieldedArray = Yielded.from([1, 2, 3]);
    expect(yieldedArray.return).toBeUndefined();
    expect(Yielded.from(new Set([1])).return).toBeUndefined();
    expect(Yielded.from("ab").return).toBeUndefined();
    expect(yieldedArray.next()).toEqual({ value: 1, done: false });
    expect(yieldedArray.toArray()).toEqual([2, 3]);
  });

  test("over a generator, it has the generator's throw(), and a generator that catches goes on", () => {
    const native = Iterator.from(catching());
    expect(native.next()).toEqual({ value: 1, done: false });
    expect(native.throw!("x")).toEqual({ value: "caught x", done: false });
    expect(native.next()).toEqual({ value: 2, done: false });

    const yielded = Yielded.from(catching()) as unknown as Generator<unknown>;
    expect(yielded.next()).toEqual({ value: 1, done: false });
    expect(yielded.throw("x")).toEqual({ value: "caught x", done: false });
    expect(yielded.next()).toEqual({ value: 2, done: false });
  });

  test("over a plain iterator, it has return() but not the iterator's throw()", () => {
    const native = Iterator.from(countingReads()) as Partial<Generator>;
    expect(native.return).toBeTypeOf("function");
    expect(native.throw).toBeUndefined();

    const yielded = Yielded.from(
      countingReads(),
    ) as unknown as Partial<Generator>;
    expect(yielded.return).toBeTypeOf("function");
    expect(yielded.throw).toBeUndefined();
  });

  test("after a step, it has no throw(), as a helper has none", () => {
    const native = Iterator.from(catching()).map(
      (n) => n,
    ) as Partial<Generator>;
    expect(native.return).toBeTypeOf("function");
    expect(native.throw).toBeUndefined();

    const yielded = Yielded.from(catching());
    for (const stepped of [yielded.map((n) => n), yielded.tap(() => {})]) {
      const iterator = stepped as unknown as Partial<Generator>;
      expect(iterator.return).toBeTypeOf("function");
      expect(iterator.throw).toBeUndefined();
    }
  });

  test("after done, next() reads a plain iterator again, as the wrapper passes it on", () => {
    const nativeSource = countingReads();
    const native = Iterator.from(nativeSource);
    expect(native.toArray()).toEqual([1, 2, 3]);
    expect(native.next()).toEqual({ value: undefined, done: true });
    expect(nativeSource.reads).toBe(5);

    const yieldedSource = countingReads();
    const yielded = Yielded.from(yieldedSource);
    expect(yielded.toArray()).toEqual([1, 2, 3]);
    expect(yielded.next()).toEqual({ value: undefined, done: true });
    expect(yieldedSource.reads).toBe(5);
  });
});

/** A plain iterator over 1, 2, 3 whose `next` is a getter that counts its reads. */
function nextByGetter() {
  let index = 0;
  const counts = { nextReads: 0 };
  const next = () =>
    index < 3
      ? { value: ++index, done: false as const }
      : { value: undefined, done: true as const };
  const iterator = Object.defineProperty({}, "next", {
    get() {
      counts.nextReads++;
      return next;
    },
  }) as Iterator<number>;
  return { iterator, counts };
}

// `Iterator.from` reads a plain iterator's `next` once and keeps it (its
// `GetIteratorDirect`). It returns an iterator that inherits from
// `Iterator.prototype` as it is, and each helper or resolver reads its `next`
// once, when it starts.
describe("#411: the source's next is read as Iterator.from reads it", () => {
  test("a plain iterator's next is read once, when the pipeline is built", () => {
    const native = nextByGetter();
    expect(
      Iterator.from(native.iterator)
        .map((n) => n * 10)
        .toArray(),
    ).toEqual([10, 20, 30]);
    expect(native.counts.nextReads).toBe(1);

    const yielded = nextByGetter();
    expect(
      Yielded.from(yielded.iterator)
        .map((n) => n * 10)
        .toArray(),
    ).toEqual([10, 20, 30]);
    expect(yielded.counts.nextReads).toBe(1);
  });

  test("an iterator's own next is read once by Iterator.from and once by each consumer", () => {
    const native = nextByGetter();
    Object.setPrototypeOf(native.iterator, Iterator.prototype);
    const nativeIterator = Iterator.from(native.iterator);
    expect(nativeIterator.find((n) => n === 1)).toBe(1);
    expect(nativeIterator.toArray()).toEqual([2, 3]);
    expect(native.counts.nextReads).toBe(3);

    const yielded = nextByGetter();
    Object.setPrototypeOf(yielded.iterator, Iterator.prototype);
    const yieldedIterator = Yielded.from(yielded.iterator);
    expect(yieldedIterator.find((n) => n === 1)).toBe(1);
    expect(yieldedIterator.toArray()).toEqual([2, 3]);
    expect(yielded.counts.nextReads).toBe(3);
  });
});
