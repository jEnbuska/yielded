import { describe, expect, test } from "vitest";
import { Yielded } from "../../src/index.ts";

// Reproductions for #149. Each test fails on `dev`.

type ISelector = (next: number, index: number) => number;

// maxBy's types don't declare the selector's `index` yet, though every flow
// passes it (#152), so its selectors go through this cast.
const asMaxBySelector = (selector: ISelector) =>
  selector as (next: number) => number;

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

describe("minBy and maxBy reproductions", () => {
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
