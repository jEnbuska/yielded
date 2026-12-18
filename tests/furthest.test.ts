import { describe, expect, test } from "vitest";
import { Yielded } from "../src/index.ts";
import { later } from "./utils.ts";

// Who goes on when several can: always the work furthest down the pipeline.

/** Gives each of `items` after `ms`, and notes when it does. */
async function* slowly(items: number[], ms: number, log: string[]) {
  for (const item of items) {
    await later(undefined, ms);
    log.push(`read ${item}`);
    yield item;
  }
}
const take = (ms: number) => Yielded.map((n: number) => later(n, ms));

describe.each(["unordered", "many-per-step"] as const)(
  "the work furthest down goes on first, with order: %j",
  (order) => {
    test("an item that is ready in a block doesn't wait for the source", async () => {
      const log: string[] = [];
      await Yielded(
        slowly([1, 2, 3], 40, log),
        Yielded.compose(take(5), { concurrent: [3, order] }),
        { concurrent: 2 },
      ).forEach((item) => log.push(`out ${item}`));
      expect(log).toEqual([
        "read 1",
        "out 1",
        "read 2",
        "out 2",
        "read 3",
        "out 3",
      ]);
    });

    test("nor for an operator before the block", async () => {
      const log: string[] = [];
      await Yielded(
        [1, 2, 3],
        take(40),
        Yielded.tap((item) => log.push(`into the block ${item}`)),
        Yielded.compose(take(5), { concurrent: [3, order] }),
        { concurrent: 2 },
      ).forEach((item) => log.push(`out ${item}`));
      // The pipeline's 2 runners bring 1 and 2. They are out before 3 is,
      // which one of the runners brings meanwhile.
      expect(log).toEqual([
        "into the block 1",
        "into the block 2",
        "out 1",
        "out 2",
        "into the block 3",
        "out 3",
      ]);
    });

    test("with two blocks, each goes on while the other waits", async () => {
      const log: string[] = [];
      await Yielded(
        slowly([1, 2, 3], 40, log),
        Yielded.compose(take(5), { concurrent: [2, order] }),
        Yielded.tap((item) => log.push(`between ${item}`)),
        Yielded.compose(take(5), { concurrent: [2, order] }),
        { concurrent: 2 },
      ).forEach((item) => log.push(`out ${item}`));
      expect(log).toEqual(
        [1, 2, 3].flatMap((n) => [`read ${n}`, `between ${n}`, `out ${n}`]),
      );
    });

    test.each([
      ["first", 10],
      ["last", 0],
    ])(
      "when two waits end at once, the one further down goes on first, though it began %s",
      async (_name, ms) => {
        const gate = Promise.withResolvers<void>();
        const log: string[] = [];
        const gated =
          (item: number, at: number, wait: number) => async (n: number) => {
            if (n === item) {
              await later(undefined, wait);
              await gate.promise;
            }
            return n + at;
          };
        const result = Yielded(
          [1, 2],
          Yielded.map(gated(2, 0, ms)),
          Yielded.tap((n) => log.push(`before the block ${n}`)),
          Yielded.compose(
            Yielded.map(gated(1, 0, 10 - ms)),
            Yielded.tap((n) => log.push(`in the block ${n}`)),
            { concurrent: [2, order] },
          ),
          Yielded.tap((n) => log.push(`after the block ${n}`)),
          { concurrent: 2 },
        ).toArray();
        await later(undefined, 30);
        expect(log.splice(0)).toEqual(["before the block 1"]);
        gate.resolve();
        expect(await result).toEqual([1, 2]);
        expect(log).toEqual([
          "in the block 1",
          "after the block 1",
          "before the block 2",
          "in the block 2",
          "after the block 2",
        ]);
      },
    );

    test("the items in a block go on while the pipeline's reader is busy", async () => {
      const log: string[] = [];
      const step = (name: string) =>
        Yielded.map((n: number) => {
          log.push(`${name} ${n}`);
          return later(n, 5);
        });
      const pipeline = Yielded(
        [1, 2],
        Yielded.compose(step("first"), step("second"), step("third"), {
          concurrent: [2, order],
        }),
        { concurrent: 2 },
      );
      await pipeline.next();
      log.length = 0;
      await later(undefined, 30);
      const before = [...log];
      expect(await pipeline.next()).toEqual({ done: false, value: 2 });
      // Item 2 was through already, whether or not anyone asked for it.
      expect(log).toEqual(before);
    });

    test("a stop after the block doesn't wait for a read that is running", async () => {
      const log: string[] = [];
      const started = performance.now();
      const source = slowly([1], 1, log);
      const never = (async function* () {
        yield* source;
        await later(undefined, 300);
        yield 2;
      })();
      expect(
        await Yielded(
          never,
          Yielded.compose(take(5), { concurrent: [2, order] }),
          { concurrent: 2 },
        ).first(),
      ).toBe(1);
      expect(performance.now() - started).toBeLessThan(200);
    });

    test("a read that fails after the source was closed is nobody's error", async () => {
      const failing = (async function* () {
        yield 1;
        await later(undefined, 20);
        throw new Error("too late");
      })();
      const result = await Yielded(
        failing,
        Yielded.compose(take(1), { concurrent: [2, order] }),
        Yielded.take(1),
        // Still busy when the read fails.
        Yielded.batch(() => true),
        Yielded.map((group) => later(group, 60)),
        { concurrent: [2, "one-per-step"] },
      ).toArray();
      expect(result).toEqual([[1]]);
    });

    test("an error while the pipeline's reader is busy comes with its next item", async () => {
      const failing = (async function* () {
        yield 1;
        await later(undefined, 10);
        throw new Error("in between");
      })();
      const pipeline = Yielded(failing, take(1), { concurrent: [2, order] });
      expect(await pipeline.next()).toEqual({ done: false, value: 1 });
      // It comes now, with nobody asking for an item.
      await later(undefined, 25);
      await expect(pipeline.next()).rejects.toThrow("in between");
      expect(await pipeline.next()).toEqual({ done: true, value: undefined });
    });

    test("an error before a block rejects, though items in it still wait", async () => {
      const error = new Error("source");
      const failing = (async function* () {
        yield 1;
        await later(undefined, 5);
        throw error;
      })();
      await expect(
        Yielded(
          failing,
          Yielded.compose(take(200), { concurrent: [2, order] }),
          { concurrent: 2 },
        ).toArray(),
      ).rejects.toBe(error);
    });
  },
);
