import { describe, expect, test } from "vitest";
import { Yielded } from "../../src/index.ts";
import { createTestSets } from "../utils/createTestSets.ts";

// #40: every flow converts and clamps the count like the native
// Iterator.prototype.take/drop: ToNumber, then ToIntegerOrInfinity (1.5 -> 1,
// -0.5 -> 0, Infinity stays). Where the native helper throws, the method throws
// the same error type when it's called, with the library's own message.

type ICountMethod = "take" | "drop" | "dropLast" | "toLast";

const source = [1, 2, 3];

const valid: Record<
  ICountMethod,
  Array<[count: number, expected: number[]]>
> = {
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
  dropLast: [
    [0, [1, 2, 3]],
    [1.5, [1, 2]],
    [-0.5, [1, 2, 3]],
    [5, []],
    [Infinity, []],
  ],
  toLast: [
    [0, []],
    [1.5, [3]],
    [-0.5, []],
    [5, [1, 2, 3]],
    [Infinity, [1, 2, 3]],
  ],
};

// Values the native helpers reject, with the library's message for each.
const invalid: Array<[count: unknown, message: string]> = [
  [
    NaN,
    "count must be from 0 to Number.MAX_SAFE_INTEGER, or Infinity, but got NaN",
  ],
  [
    -1,
    "count must be from 0 to Number.MAX_SAFE_INTEGER, or Infinity, but got -1",
  ],
  [
    -1.5,
    "count must be from 0 to Number.MAX_SAFE_INTEGER, or Infinity, but got -1.5",
  ],
  [
    -Infinity,
    "count must be from 0 to Number.MAX_SAFE_INTEGER, or Infinity, but got -Infinity",
  ],
  [
    undefined,
    "count must be from 0 to Number.MAX_SAFE_INTEGER, or Infinity, but got undefined (converts to NaN)",
  ],
  [
    "x",
    'count must be from 0 to Number.MAX_SAFE_INTEGER, or Infinity, but got "x" (converts to NaN)',
  ],
  [
    "-2",
    'count must be from 0 to Number.MAX_SAFE_INTEGER, or Infinity, but got "-2" (converts to -2)',
  ],
  [
    {},
    "count must be from 0 to Number.MAX_SAFE_INTEGER, or Infinity, but got [object Object] (converts to NaN)",
  ],
  [
    Number.MAX_VALUE,
    "count must be from 0 to Number.MAX_SAFE_INTEGER, or Infinity, but got 1.7976931348623157e+308",
  ],
  [
    2 ** 53,
    "count must be from 0 to Number.MAX_SAFE_INTEGER, or Infinity, but got 9007199254740992",
  ],
  [Symbol("n"), "count must be a number, but got Symbol(n)"],
  [1n, "count must be a number, but got 1n"],
];

const nativeLike = {
  take: "take",
  drop: "drop",
  dropLast: "drop",
  toLast: "take",
} as const;

type IPipeline = ReturnType<
  typeof createTestSets<number>
>["modes"][number]["yielded"];

// What each method gives for a count: the operators' items, or toLast's
// result.
const resultOf: Record<
  ICountMethod,
  (yielded: IPipeline, count: number) => unknown
> = {
  take: (yielded, count) => yielded.take(count).toArray(),
  drop: (yielded, count) => yielded.drop(count).toArray(),
  dropLast: (yielded, count) => yielded.dropLast(count).toArray(),
  toLast: (yielded, count) => yielded.toLast(count),
};

// The error the native helper throws for this count, or undefined where this
// runtime's native helper accepts it: Node.js 22 and 24 accept finite counts
// above Number.MAX_SAFE_INTEGER, which current browsers reject with a
// RangeError, so those expect a RangeError.
function nativeErrorType(
  like: "take" | "drop",
  count: unknown,
): typeof Error | undefined {
  try {
    [].values()[like](count as number);
  } catch (error) {
    return (error as Error).constructor as typeof Error;
  }
  return undefined;
}

describe("count arguments", () => {
  for (const method of Object.keys(valid) as ICountMethod[]) {
    describe(method, () => {
      for (const [count, expected] of valid[method]) {
        describe(`${method}(${count})`, () => {
          createTestSets(source).modes.forEach(({ mode, yielded }) => {
            test(mode, async () => {
              expect(await resultOf[method](yielded, count)).toStrictEqual(
                expected,
              );
            });
          });
        });
      }

      for (const [count, message] of invalid) {
        const type = nativeErrorType(nativeLike[method], count) ?? RangeError;
        describe(`${method}(${String(count)}) throws a ${type.name} when called`, () => {
          createTestSets(source).modes.forEach(({ mode, yielded }) => {
            test(mode, () => {
              const call = () => yielded[method](count as number);
              expect(call).toThrowError(type);
              expect(call).toThrowError(`${method}(count): ${message}`);
            });
          });
        });
      }
    });
  }

  // Values the native helpers convert to a count are converted the same way,
  // with ToNumber called once, as natively.
  const coerced: unknown[] = [
    null,
    "2",
    true,
    false,
    " 1 ",
    "",
    "0x2",
    "1e0",
    [],
    [2],
    -0,
    -0.5,
    2.9,
    Number.MAX_SAFE_INTEGER,
    "1e400",
    "Infinity",
  ];
  for (const method of ["take", "drop"] as const) {
    for (const count of coerced) {
      const native = source.values();
      const expected = native[method](count as number).toArray();
      describe(`${method}(${String(count)}) matches the native ${method}`, () => {
        createTestSets(source).modes.forEach(({ mode, yielded }) => {
          test(mode, async () => {
            expect(
              await yielded[method](count as number).toArray(),
            ).toStrictEqual(expected);
          });
        });
      });
    }

    describe(`${method} converts an object count once, like native ${method}`, () => {
      createTestSets(source).modes.forEach(({ mode, yielded }) => {
        test(mode, async () => {
          let calls = 0;
          const count = {
            valueOf() {
              calls++;
              return 2;
            },
          };
          const native = source.values();
          const expected = native[method](count as never).toArray();
          expect(calls).toBe(1);
          expect(await yielded[method](count as never).toArray()).toStrictEqual(
            expected,
          );
          expect(calls).toBe(2);
        });
      });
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
        test("parallel(5), more than the source", async () => {
          const result = await create().parallel(5).toArray();
          expect(result.toSorted()).toStrictEqual(source);
        });

        test.each([
          [0, "0"],
          [1.5, "1.5"],
          [0.5, "0.5"],
          [51, "51"],
          [Infinity, "Infinity"],
          [NaN, "NaN"],
          [-1, "-1"],
          ["2" as unknown as number, '"2"'],
          [null as unknown as number, "null"],
        ])("parallel(%s) throws a RangeError when called", (count, shown) => {
          expect(() => create().parallel(count)).toThrowError(RangeError);
          expect(() => create().parallel(count)).toThrowError(
            `parallel(count): count must be an integer from 1 to 50, but got ${shown}`,
          );
        });
      });
    }
  });
});
