import { describe, expect, test } from "vitest";
import type { INextYielded, IYieldedFlow } from "../../../general/types.ts";
import { Yielded } from "../../../index.ts";
import {
  createTestSets,
  handleExpect,
} from "../../../../tests/utils/createTestSets.ts";
import { delay } from "../../../../tests/utils/delay.ts";

/* Verify typing after flat is expected */
function verify<T>() {
  return (_: T) => {};
}
describe("flat", () => {
  {
    const numbers = [1, 2, 3];
    function flatten<
      const TFlow extends IYieldedFlow,
      T,
      const D extends number,
    >(
      yielded: INextYielded<T, TFlow>,
      depth: D,
    ): Array<FlatArray<T[], D>> | Promise<Array<FlatArray<T[], D>>> {
      return (
        yielded
          .tap(verify<FlatArray<T[], 0>>())
          .flat(depth)
          // Verify typing works correctly
          .tap(verify<FlatArray<T[], D>>())
          .toArray()
      );
    }
    describe("depth 0", () => {
      const depth = 0;
      describe("singles", () => {
        createTestSets(numbers).modes.forEach(({ yielded, mode }) => {
          test(mode, async () => {
            const result: number[] = await flatten(yielded, depth);
            expect(result).toStrictEqual(numbers);
          });
        });
      });
      describe("1 deep array", () => {
        createTestSets([numbers]).modes.forEach(({ yielded, mode }) => {
          test(mode, async () => {
            const result: number[][] = await flatten(yielded, depth);
            expect(result).toStrictEqual([numbers]);
          });
        });
      });
      describe(`2 deep array`, () => {
        createTestSets([[numbers]]).modes.forEach(({ yielded, mode }) => {
          test(mode, async () => {
            const result: number[][][] = await flatten(yielded, depth);
            expect(result).toStrictEqual([[numbers]]);
          });
        });
      });
    });

    describe("depth 1", () => {
      const depth = 1;
      describe("singles", () => {
        createTestSets(numbers).modes.forEach(({ yielded, mode }) => {
          test(mode, async () => {
            const result: number[] = await flatten(yielded, depth);
            expect(result).toStrictEqual(numbers);
          });
        });
      });
      describe("1 deep array", () => {
        createTestSets([numbers]).modes.forEach(({ yielded, mode }) => {
          test(mode, async () => {
            const result: number[] = await flatten(yielded, depth);
            expect(result).toStrictEqual(numbers);
          });
        });
      });
      describe(`2 deep array`, () => {
        createTestSets([[numbers]]).modes.forEach(({ yielded, mode }) => {
          test(mode, async () => {
            const result: number[][] = await flatten(yielded, depth);
            expect(result).toStrictEqual([numbers]);
          });
        });
      });
      describe(`3 deep array`, () => {
        createTestSets([[[numbers]]]).modes.forEach(({ yielded, mode }) => {
          test(mode, async () => {
            const result: number[][][] = await flatten(yielded, depth);
            expect(result).toStrictEqual([[numbers]]);
          });
        });
      });
    });

    describe("depth 2", () => {
      const depth = 2;
      describe("singles", () => {
        createTestSets(numbers).modes.forEach(({ yielded, mode }) => {
          test(mode, async () => {
            const result: number[] = await flatten(yielded, depth);
            expect(result).toStrictEqual(numbers);
          });
        });
      });
      describe("1 deep array", () => {
        createTestSets([numbers]).modes.forEach(({ yielded, mode }) => {
          test(mode, async () => {
            const result: number[] = await flatten(yielded, depth);
            expect(result).toStrictEqual(numbers);
          });
        });
      });
      describe(`2 deep array`, () => {
        createTestSets([[numbers]]).modes.forEach(({ yielded, mode }) => {
          test(mode, async () => {
            const result: number[] = await flatten(yielded, depth);
            expect(result).toStrictEqual(numbers);
          });
        });
      });
      describe(`3 deep array`, () => {
        createTestSets([[[numbers]]]).modes.forEach(({ yielded, mode }) => {
          test(mode, async () => {
            const result: number[][] = await flatten(yielded, depth);
            expect(result).toStrictEqual([numbers]);
          });
        });
      });
      describe(`4 deep array`, () => {
        createTestSets([[[[numbers]]]]).modes.forEach(({ yielded, mode }) => {
          test(mode, async () => {
            const result: number[][][] = await flatten(yielded, depth);
            expect(result).toStrictEqual([[numbers]]);
          });
        });
      });
    });

    describe("depth 3", () => {
      const depth = 3;
      describe("singles", () => {
        createTestSets(numbers).modes.forEach(({ yielded, mode }) => {
          test(mode, async () => {
            const result: number[] = await flatten(yielded, depth);
            expect(result).toStrictEqual(numbers);
          });
        });
      });
      describe("1 deep array", () => {
        createTestSets([numbers]).modes.forEach(({ yielded, mode }) => {
          test(mode, async () => {
            const result: number[] = await flatten(yielded, depth);
            expect(result).toStrictEqual(numbers);
          });
        });
      });
      describe(`2 deep array`, () => {
        createTestSets([[numbers]]).modes.forEach(({ yielded, mode }) => {
          test(mode, async () => {
            const result: number[] = await flatten(yielded, depth);
            expect(result).toStrictEqual(numbers);
          });
        });
      });
      describe(`3 deep array`, () => {
        createTestSets([[[numbers]]]).modes.forEach(({ yielded, mode }) => {
          test(mode, async () => {
            const result: number[] = await flatten(yielded, depth);
            expect(result).toStrictEqual(numbers);
          });
        });
      });
      describe(`4 deep array`, () => {
        createTestSets([[[[numbers]]]]).modes.forEach(({ yielded, mode }) => {
          test(mode, async () => {
            const result: number[][] = await flatten(yielded, depth);
            expect(result).toStrictEqual([numbers]);
          });
        });
      });
      describe(`5 deep array`, () => {
        createTestSets([[[[[numbers]]]]]).modes.forEach(({ yielded, mode }) => {
          test(mode, async () => {
            const result: number[][][] = await flatten(yielded, depth);
            expect(result).toStrictEqual([[numbers]]);
          });
        });
      });
    });

    describe("mixed", () => {
      const input = [1, [2, [3, [4, [5]]]]];
      describe("depth 0", () => {
        createTestSets([1, [2, [3, [4, [5]]]]]).modes.forEach(
          ({ mode, yielded }) => {
            test(mode, async () => {
              const result = (await flatten(yielded, 0)) satisfies Array<
                | number
                | Array<number | Array<number | Array<number | number[]>>>
              >;
              expect(result).toStrictEqual(input);
            });
          },
        );
      });
      describe("depth 1", () => {
        createTestSets([1, [2, [3, [4, [5]]]]]).modes.forEach(
          ({ mode, yielded }) => {
            test(mode, async () => {
              const result = (await flatten(yielded, 1)) satisfies Array<
                number | Array<number | Array<number | number[]>>
              >;
              expect(result).toStrictEqual([1, 2, [3, [4, [5]]]]);
            });
          },
        );
      });
      describe("depth 2", () => {
        createTestSets([1, [2, [3, [4, [5]]]]]).modes.forEach(
          ({ mode, yielded }) => {
            test(mode, async () => {
              const result = (await flatten(yielded, 2)) satisfies Array<
                number | Array<number | number[]>
              >;
              expect(result).toStrictEqual([1, 2, 3, [4, [5]]]);
            });
          },
        );
      });
      describe("depth 3", () => {
        createTestSets([1, [2, [3, [4, [5]]]]]).modes.forEach(
          ({ mode, yielded }) => {
            test(mode, async () => {
              const result = (await flatten(yielded, 3)) satisfies Array<
                number | number[]
              >;
              expect(result).toStrictEqual([1, 2, 3, 4, [5]]);
            });
          },
        );
      });

      describe("depth 4", () => {
        createTestSets([1, [2, [3, [4, [5]]]]]).modes.forEach(
          ({ mode, yielded }) => {
            test(mode, async () => {
              const result = (await flatten(
                yielded,
                4,
              )) satisfies Array<number>;
              expect(result).toStrictEqual([1, 2, 3, 4, 5]);
            });
          },
        );
      });
    });
  }

  describe("flat mixed", () => {
    createTestSets([[[1, 2]], [], [3, [4, 5]]]).modes.forEach(
      ({ mode, yielded }) => {
        test(mode, async () => {
          const result = (await yielded.flat(5).toArray()) satisfies number[]; // [1,2,3,4,5]

          await handleExpect(mode, result, [1, 2, 3, 4, 5]);
        });
      },
    );
  });

  describe("from empty", () => {
    createTestSets<number>([]).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        const result = (await yielded.flat(5).toArray()) satisfies number[];
        expect(result).toStrictEqual([]);
      });
    });
  });

  describe("from nested empty", () => {
    createTestSets<number[]>([[], []]).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        const result = (await yielded.flat(5).toArray()) satisfies number[];
        expect(result).toStrictEqual([]);
      });
    });
  });

  describe("depth coerced like Array.prototype.flat", () => {
    const data = [1, [2, [3]]];
    const depths: unknown[] = [
      undefined,
      NaN,
      null,
      0.5,
      -0.5,
      -1,
      1.5,
      "2",
      Infinity,
    ];
    depths.forEach((depth) => {
      describe(String(depth), () => {
        createTestSets(data).modes.forEach(({ mode, yielded }) => {
          test(mode, async () => {
            const result = await yielded.flat(depth as number).toArray();
            expect(result).toStrictEqual(data.flat(depth as number));
          });
        });
      });
    });
  });

  describe("from documentation examples", () => {
    test("flat default dept", () => {
      expect(
        Yielded.from([[1], [2], [3]])
          .flat()
          .toArray() satisfies number[],
      ).toStrictEqual([1, 2, 3]);
    });

    test("flat dept 2", () => {
      expect(
        Yielded.from([[1], [[2]], [[[3]]]])
          .flat(2)
          .toArray() satisfies Array<number | number[]>,
      ).toStrictEqual([1, 2, [3]]);
    });
    test("flat default dept mixed values", () => {
      expect(
        Yielded.from([1, [2, [3, 4]], 5])
          .flat()
          .toArray() satisfies Array<number | number[]>,
      ).toStrictEqual([1, 2, [3, 4], 5]);
    });
  });
  // #188: the parallel flow doesn't drain one array before the others, before
  // or after the source ends.
  describe("parallel: arrays take turns when their items are ready", () => {
    test("source done", async () => {
      const result = await Yielded.from([
        [1, 2, 3],
        [4, 5, 6],
      ])
        .parallel(3)
        .flat()
        .toArray();
      expect(result).toStrictEqual([1, 4, 2, 5, 3, 6]);
    });
    test("source still running", async () => {
      const result = await Yielded.from([
        [1, 2, 3],
        [4, 5, 6],
        [7, 8, 9],
      ])
        .parallel(2)
        .flat()
        .toArray();
      expect(result).toStrictEqual([1, 4, 2, 5, 3, 6, 7, 8, 9]);
    });
    test("parallel(1) keeps the sync order", async () => {
      const result = await Yielded.from([
        [1, 2, 3],
        [4, 5, 6],
      ])
        .parallel(1)
        .flat()
        .toArray();
      expect(result).toStrictEqual([1, 2, 3, 4, 5, 6]);
    });
  });
  describe("flat promises", () => {
    createTestSets<Array<Promise<number> | number>>([
      [Promise.resolve(1), delay(5, 2)],
      [delay(2, 5)],
      [Promise.resolve(1), 1],
      [delay(2, 1)],
      [Promise.resolve(23), 1],
      [delay(15, 2)],
      [Promise.resolve(42), delay(15, 2)],
      [delay(15, 2)],
    ]).allAsyncModes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        const result = (await yielded.flat().toArray()) satisfies number[];
        await handleExpect(
          mode,
          result,
          [1, 5, 2, 1, 1, 2, 23, 1, 15, 42, 15, 15],
        );
      });
    });
  });
});
