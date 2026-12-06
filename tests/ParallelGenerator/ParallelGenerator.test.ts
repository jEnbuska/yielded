import { describe, expect, test } from "vitest";
import { ParallelGenerator } from "../../src/flows/parallel/ParallelGenerator.ts";
import { PipelineController } from "../../src/pipeline/PipelineSignal.ts";
import { ParallelYielded } from "../../src/flows/parallel/ParallelYielded.ts";
import { delay } from "../utils/delay.ts";
import { MockIYieldedParallelGenerator } from "../utils/MockGenerators.ts";

/** A pipeline signal with no `AbortSignal` and no source to close. */
const pipelineSignal = () => new PipelineController(undefined, () => {});

describe("ParallelGenerator", () => {
  describe("handleNext", () => {
    test("empty generator, parallel 1", async () => {
      const generator = ParallelGenerator.create({
        signal: pipelineSignal(),
        name: "_test",
        generator: MockIYieldedParallelGenerator([]),
        parallelCount: 1,
        async *onNext() {
          throw new Error("Should not be called");
        },
      });
      const result = await generator.next();
      expect(result.done).toBe(true);
    });
    test("empty generator, parallel 3", async () => {
      const generator = ParallelGenerator.create({
        signal: pipelineSignal(),
        name: "_test",
        generator: MockIYieldedParallelGenerator([]),
        parallelCount: 1,
        async *onNext() {
          throw new Error("Should not be called");
        },
      });
      const result = await generator.next();
      expect(result.done).toBe(true);
    });

    test("generator with one sync, parallel 1", async () => {
      const generator = ParallelGenerator.create<number, number>({
        signal: pipelineSignal(),
        name: "_test",
        generator: MockIYieldedParallelGenerator([1]),
        parallelCount: 1,
        async *onNext(next) {
          yield next;
        },
      });
      const result1 = await generator.next();
      expect(result1.done).toBe(false);
      expect(await result1.value).toBe(1);
      const result2 = await generator.next();
      expect(result2.done).toBe(true);
    });

    test("generator with 5 sync, parallel 1", async () => {
      const values = [1, Promise.resolve(2), 3, 4, 5];
      const generator = ParallelGenerator.create<number, number>({
        signal: pipelineSignal(),
        name: "_test",
        generator: MockIYieldedParallelGenerator(values),
        parallelCount: 1,
        async *onNext(next) {
          return yield next;
        },
      });
      for (const value of values) {
        const result = await generator.next();
        expect(result.done).toBe(false);
        expect(await result.value).toBe(await value);
      }
      const { done } = await generator.next();
      expect(done).toStrictEqual(true);
    });

    test("generator with 5 sync, parallel 5", async () => {
      const values = [1, Promise.resolve(2), 3, 4, 5];
      const generator = ParallelGenerator.create<number, number>({
        signal: pipelineSignal(),
        name: "_test",
        generator: MockIYieldedParallelGenerator(values),
        parallelCount: 5,
        async *onNext(next) {
          return yield next;
        },
      });
      for (const value of values) {
        const result = await generator.next();
        expect(result.done).toBe(false);
        expect(await result.value).toBe(await value);
      }
      const { done } = await generator.next();
      expect(done).toStrictEqual(true);
    });
  });
  describe("toArray", () => {
    test("generator with 5 async, parallel 5", async () => {
      const inputTemplate = [
        [1, 300],
        [2, 50],
        [3, 0],
        [4, 200],
        [5, 400],
      ] as const;
      const input = inputTemplate.map(([v, ms]) => delay(v, ms));
      const mock = MockIYieldedParallelGenerator(input);
      const array = await new ParallelYielded(
        ParallelGenerator.create<number, number>({
          signal: pipelineSignal(),
          generator: mock,
          parallelCount: 5,
          name: "_test",
          async *onNext(next) {
            return yield next;
          },
        }),
        5,
        pipelineSignal(),
      ).toArray();

      const expected = inputTemplate
        .toSorted((a, b) => a[1] - b[1])
        .map(([v]) => v);
      expect(array).toEqual(expected);
    });

    test("generator with 5 async, parallel 3", async () => {
      const inputTemplate = [
        [1, 300],
        [2, 50],
        [3, 0],
        [4, 200],
        [5, 400],
      ] as const;
      const input = inputTemplate.map(([v, ms]) => delay(v, ms));
      const mock = MockIYieldedParallelGenerator(input);
      const array = await new ParallelYielded(
        ParallelGenerator.create<number, number>({
          signal: pipelineSignal(),
          generator: mock,
          parallelCount: 3,
          name: "_test",
          async *onNext(next) {
            return yield next;
          },
        }),
        3,
        pipelineSignal(),
      ).toArray();
      expect(array).toStrictEqual([3, 2, 4, 1, 5]);
    });
    test("generator with 5 async, parallel 2", async () => {
      const inputTemplate = [
        [1, 300],
        [2, 50],
        [3, 0],
        [4, 200],
        [5, 400],
      ] as const;
      const input = inputTemplate.map(([v, ms]) => delay(v, ms));
      const mock = MockIYieldedParallelGenerator(input);
      const array = await new ParallelYielded(
        ParallelGenerator.create<number, number>({
          signal: pipelineSignal(),
          generator: mock,
          parallelCount: 2,
          name: "_test",
          async *onNext(next) {
            return yield next;
          },
        }),
        2,
        pipelineSignal(),
      ).toArray();
      expect(array).toStrictEqual([2, 3, 4, 1, 5]);
    });
  });
});
