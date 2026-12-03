import { describe, expect, test } from "vitest";
import { Yielded } from "../../src/index.ts";

// Reproductions for #149 and #171. Each test fails on `dev` and passes with
// the fix in #224.

type ISelector = (next: number, index: number) => number;

// maxBy's types don't declare the selector's `index` yet, though every flow
// passes it (#152), so its selectors go through this cast.
const asMaxBySelector = (selector: ISelector) =>
  selector as (next: number) => number;

const sync = [
  {
    resolver: "minBy",
    run: (source: Iterable<number>, selector: ISelector) =>
      Yielded.from(source).minBy(selector),
  },
  {
    resolver: "maxBy",
    run: (source: Iterable<number>, selector: ISelector) =>
      Yielded.from(source).maxBy(asMaxBySelector(selector)),
  },
] as const;

const awaited = [
  {
    resolver: "minBy",
    run: (source: Iterable<number>, selector: ISelector) =>
      Yielded.from(source).awaited().minBy(selector),
  },
  {
    resolver: "maxBy",
    run: (source: Iterable<number>, selector: ISelector) =>
      Yielded.from(source).awaited().maxBy(asMaxBySelector(selector)),
  },
] as const;

const parallel = [
  {
    resolver: "minBy",
    run: (source: Iterable<number>, count: number, selector: ISelector) =>
      Yielded.from(source).parallel(count).minBy(selector),
    runWithDefault: (
      source: Iterable<number>,
      count: number,
      selector: ISelector,
    ) => Yielded.from(source).parallel(count).minBy(selector, 0),
  },
  {
    resolver: "maxBy",
    run: (source: Iterable<number>, count: number, selector: ISelector) =>
      Yielded.from(source).parallel(count).maxBy(asMaxBySelector(selector)),
    runWithDefault: (
      source: Iterable<number>,
      count: number,
      selector: ISelector,
    ) =>
      Yielded.from(source).parallel(count).maxBy(asMaxBySelector(selector), 0),
  },
] as const;

function boom(): never {
  throw new Error("boom");
}

function closableSource() {
  const state = { closed: false };
  function* source() {
    try {
      yield 1;
      yield 2;
      yield 3;
    } finally {
      state.closed = true;
    }
  }
  return { state, source: source() };
}

describe("minBy and maxBy reproductions", () => {
  // #171: a selector that throws on the first item must still close the
  // source, as a throw on a later item does.
  describe("a selector that throws on the first item closes the source", () => {
    sync.forEach(({ resolver, run }) => {
      test(`${resolver} sync`, () => {
        const { state, source } = closableSource();
        expect(() => run(source, boom)).toThrow("boom");
        expect(state.closed, "the source's finally block ran").toBe(true);
      });
    });
    awaited.forEach(({ resolver, run }) => {
      test(`${resolver} async`, async () => {
        const { state, source } = closableSource();
        await expect(run(source, boom)).rejects.toThrow("boom");
        expect(state.closed, "the source's finally block ran").toBe(true);
      });
    });
  });

  // #149: in the parallel flow the selector gets the indexes 0 … n-1, like in
  // the sync and async flows.
  describe("parallel passes the indexes 0 … n-1 to the selector", () => {
    parallel.forEach(({ resolver, run }) => {
      test(resolver, async () => {
        const seen: number[] = [];
        await run([10, 20, 30, 40], 3, (n, index) => {
          seen.push(index);
          return n;
        });
        expect(seen.toSorted((a, b) => a - b)).toEqual([0, 1, 2, 3]);
      });
    });
  });

  // #149: with a default, the parallel flow calls the selector on a single
  // item, so its error reaches the caller, like in the sync and async flows.
  describe("parallel calls the selector on a single item with a default", () => {
    parallel.forEach(({ resolver, runWithDefault }) => {
      test(resolver, async () => {
        await expect(runWithDefault([1], 2, boom)).rejects.toThrow("boom");
      });
    });
  });
});
