import { describe, expect, test } from "vitest";
import { Yielded } from "../../src/index.ts";
import { createTestSets } from "../utils/createTestSets.ts";

// #40: every flow follows the native Iterator.prototype.take/drop. The count
// goes through ToIntegerOrInfinity (1.5 -> 1, -0.5 -> 0, Infinity stays), and
// NaN or a negative count throws a RangeError when the method is called.

type ICountMethod = "take" | "drop" | "takeLast" | "dropLast";

const source = [1, 2, 3];

const valid: Record<ICountMethod, Array<[count: number, expected: number[]]>> =
  {
    take: [
      [0, []],
      [1.5, [1]],
      [-0.5, []],
      [5, [1, 2, 3]],
      [Infinity, [1, 2, 3]],
    ],
    drop: [
      [0, [1, 2, 3]],
      [1.5, [2, 3]],
      [-0.5, [1, 2, 3]],
      [5, []],
      [Infinity, []],
    ],
    takeLast: [
      [0, []],
      [1.5, [3]],
      [-0.5, []],
      [5, [1, 2, 3]],
      [Infinity, [1, 2, 3]],
    ],
    dropLast: [
      [0, [1, 2, 3]],
      [1.5, [1, 2]],
      [-0.5, [1, 2, 3]],
      [5, []],
      [Infinity, []],
    ],
  };

const invalid: Array<[count: number, message: RegExp]> = [
  [NaN, /count must be a number, but got NaN/],
  [-1, /count must be 0 or more, but got -1/],
  [-1.5, /count must be 0 or more, but got -1.5/],
  [-Infinity, /count must be 0 or more, but got -Infinity/],
];

describe("count arguments", () => {
  for (const method of Object.keys(valid) as ICountMethod[]) {
    describe(method, () => {
      for (const [count, expected] of valid[method]) {
        describe(`${method}(${count})`, () => {
          createTestSets(source).modes.forEach(({ mode, yielded }) => {
            test(mode, async () => {
              expect(await yielded[method](count).toArray()).toStrictEqual(
                expected,
              );
            });
          });
        });
      }

      for (const [count, message] of invalid) {
        describe(`${method}(${count}) throws a RangeError when called`, () => {
          createTestSets(source).modes.forEach(({ mode, yielded }) => {
            test(mode, () => {
              expect(() => yielded[method](count)).toThrowError(RangeError);
              expect(() => yielded[method](count)).toThrowError(
                new RegExp(`^${method}\\(count\\): ${message.source}$`),
              );
            });
          });
        });
      }
    });
  }

  describe("parallel", () => {
    const flows = [
      ["sync", () => Yielded.from(source)],
      ["async", () => Yielded.from(source).awaited()],
      ["parallel", () => Yielded.from(source).parallel(2)],
    ] as const;

    for (const [flow, create] of flows) {
      describe(flow, () => {
        test("parallel(1.5) runs like parallel(1)", async () => {
          expect(await create().parallel(1.5).toArray()).toStrictEqual(source);
        });

        test("parallel(5), more than the source", async () => {
          const result = await create().parallel(5).toArray();
          expect(result.toSorted()).toStrictEqual(source);
        });

        test.each([
          [0, /count must be from 1 to 50, but got 0/],
          [0.5, /count must be from 1 to 50, but got 0.5/],
          [51, /count must be from 1 to 50, but got 51/],
          [Infinity, /count must be from 1 to 50, but got Infinity/],
          [NaN, /count must be a number, but got NaN/],
          [-1, /count must be 0 or more, but got -1/],
        ])("parallel(%s) throws a RangeError when called", (count, message) => {
          expect(() => create().parallel(count)).toThrowError(RangeError);
          expect(() => create().parallel(count)).toThrowError(
            new RegExp(`^parallel\\(count\\): ${message.source}$`),
          );
        });
      });
    }
  });
});
