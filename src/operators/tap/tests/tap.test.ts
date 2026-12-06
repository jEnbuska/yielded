import { describe, expect, test } from "vitest";
import { Yielded } from "../../../index.ts";
import { createTestSets } from "../../../../tests/utils/createTestSets.ts";
import { delay } from "../../../../tests/utils/delay.ts";
import { simpleMock } from "../../../../tests/utils/simpleMock.ts";
describe("tap", () => {
  const numbers = [1, 2];

  describe("from array", () => {
    createTestSets(numbers).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        const callback = simpleMock(numbers);
        (await yielded.tap(callback).consume()) satisfies void;
        expect(callback.getCalled()).toBe(2);
      });
    });
  });

  test("from empty", () => {
    const callback = simpleMock(numbers);
    Yielded.from<number>([]).tap(callback).consume() satisfies void;
    expect(callback.getCalled()).toBe(0);
  });

  describe("a returned Promise isn't awaited", () => {
    createTestSets(numbers).modes.forEach(({ mode, yielded }) => {
      test(mode, async () => {
        const events: string[] = [];
        await yielded
          .tap(async (n) => {
            await delay(n, 20);
            events.push(`tap ${n}`);
          })
          .tap((n) => {
            events.push(`down ${n}`);
          })
          .consume();
        // The items were passed on without waiting for the callbacks.
        expect([...events].sort()).toStrictEqual(["down 1", "down 2"]);
        await delay(undefined, 100);
        expect([...events].sort()).toStrictEqual([
          "down 1",
          "down 2",
          "tap 1",
          "tap 2",
        ]);
      });
    });
  });

  describe("a callback that throws", () => {
    createTestSets(numbers).modes.forEach(({ mode, yielded }) => {
      test(`${mode}: the error reaches the caller`, async () => {
        async function apply() {
          return yielded
            .tap(() => {
              throw new Error("tap error");
            })
            .toArray();
        }
        await expect(apply()).rejects.toThrowError("tap error");
      });
    });
  });

  describe("a callback that returns a rejected Promise", () => {
    createTestSets(numbers).modes.forEach(({ mode, yielded }) => {
      test(`${mode}: the pipeline doesn't fail, the rejection is unhandled`, async () => {
        // Vitest fails the run on an unhandled rejection, so catch them here.
        const listeners = process.listeners("unhandledRejection");
        process.removeAllListeners("unhandledRejection");
        const unhandled: unknown[] = [];
        process.on("unhandledRejection", (reason) => unhandled.push(reason));
        try {
          const result = await yielded
            .tap(async () => {
              throw new Error("rejected");
            })
            .toArray();
          expect([...result].sort()).toStrictEqual(numbers);
          await delay(undefined, 50);
          expect(unhandled).toHaveLength(numbers.length);
          for (const reason of unhandled) {
            expect(reason).toStrictEqual(new Error("rejected"));
          }
        } finally {
          process.removeAllListeners("unhandledRejection");
          for (const listener of listeners) {
            process.on("unhandledRejection", listener);
          }
        }
      });
    });
  });
});
