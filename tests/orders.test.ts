import { describe, expect, test } from "vitest";
import { Yielded, type IYieldedOrder } from "../src/index.ts";
import { later, tracked, trackedAsync } from "./utils.ts";

// The `order` option: which items may overtake which. `compose.test.ts` has
// the default, "none".

/** Those where the items come out in the source's order. */
const inOrder: IYieldedOrder[] = ["output"];

const wait = (n: number) => later(n, n);
const waiting = () => Yielded.resolve(Yielded.map(wait));

/** A mapper that takes `ms(n)` and notes when each item starts and ends. */
function noted(name: string, log: string[], ms: (n: number) => number) {
  return Yielded.resolve(
    Yielded.map(async (n: number) => {
      log.push(`${name} ${n} starts`);
      await later(undefined, ms(n));
      log.push(`${name} ${n} ends`);
      return n;
    }),
  );
}

describe.each(inOrder)("order: %j", (order) => {
  const options = { concurrent: 3, order };

  test("gives the items in the source's order, however long each takes", async () => {
    const source = [30, 5, 20, 1, 10];
    const block = Yielded.compose(waiting(), options);
    expect(await Yielded(source, block).toArray()).toEqual(source);
    expect(await Yielded(source, waiting(), options).toArray()).toEqual(source);
  });

  test("leaves items out, and gives several for one, in order", async () => {
    const result = Yielded(
      [30, 5, 20, 1, 10],
      waiting(),
      Yielded.resolve(Yielded.filter((n) => later(n !== 20, 30 - n))),
      Yielded.flatMap((n) => [n, -n]),
      options,
    ).toArray();
    expect(await result).toEqual([30, -30, 5, -5, 1, -1, 10, -10]);
  });

  test("an error comes after the items before it, and stops the ones after it", async () => {
    const { source, log } = trackedAsync([1, 2, 3, 4, 5, 6, 7, 8]);
    const error = new Error("3");
    const pipeline = Yielded(
      source,
      Yielded.resolve(
        Yielded.map(async (n) => {
          if (n === 3) throw error;
          return later(n, 20);
        }),
      ),
      options,
    );
    const items: number[] = [];
    const reading = (async () => {
      for await (const item of pipeline) items.push(item);
    })();
    await expect(reading).rejects.toBe(error);
    expect(items).toEqual([1, 2]);
    expect(log.closed).toBe(true);
    expect(log.reads).toBeLessThan(8);
  });

  test("an error nobody gets to is no error", async () => {
    const pipeline = Yielded(
      [1, 2, 3],
      Yielded.resolve(
        Yielded.map((n) => (n === 2 ? Promise.reject(n) : later(n, 10))),
      ),
      options,
    );
    expect(await pipeline.first()).toBe(1);
  });

  test("closes the source once what is after it has enough", async () => {
    const { source, log } = tracked();
    const result = Yielded(
      source,
      Yielded.compose(
        Yielded.resolve(Yielded.map((n) => later(n, 5))),
        options,
      ),
      Yielded.take(2),
    );
    expect(await result.toArray()).toEqual([1, 2]);
    expect(log.closed).toBe(true);
    expect(log.reads).toBeLessThanOrEqual(5);
  });

  test("calls no callback after an abort", async () => {
    const controller = new AbortController();
    const log: string[] = [];
    const result = Yielded(
      [1, 2, 3, 4],
      noted("a", log, () => 20),
      noted("b", log, () => 20),
      { ...options, signal: controller.signal },
    ).toArray();
    setTimeout(() => controller.abort("enough"), 5);
    await expect(result).rejects.toBe("enough");
    await later(undefined, 40);
    expect(log.filter((line) => line.startsWith("b"))).toEqual([]);
  });

  test("gives what is held when the source ends, and nothing for no items", async () => {
    const pairs = () =>
      Yielded.compose(
        Yielded.map((n: number) => n),
        Yielded.batch((group) => group.length < 2),
        options,
      );
    expect(await Yielded([1, 2, 3], pairs()).toArray()).toEqual([[1, 2], [3]]);
    expect(await Yielded([], pairs()).toArray()).toEqual([]);
  });

  test("works in itself, in a resolve, and from the beginning each time", async () => {
    const source = [12, 3, 8, 1];
    const inner = Yielded.compose(waiting(), { concurrent: 2, order });
    const outer = Yielded.compose(inner, waiting(), options);
    expect(await Yielded(source, outer).toArray()).toEqual(source);
    expect(await Yielded(source, outer).toArray()).toEqual(source);
    const resolved = Yielded.resolve(
      Yielded.compose(Yielded.map(wait), options),
    );
    expect(await Yielded(source, resolved).toArray()).toEqual(source);
  });

  test("a slow source doesn't hold an item back that is ready", async () => {
    const log: string[] = [];
    const source = (async function* () {
      for (const n of [1, 2, 3]) {
        await later(undefined, 30);
        log.push(`read ${n}`);
        yield n;
      }
    })();
    await Yielded(
      source,
      Yielded.resolve(Yielded.map((n) => later(n, 2))),
      options,
    ).forEach((n) => log.push(`out ${n}`));
    expect(log).toEqual([1, 2, 3].flatMap((n) => [`read ${n}`, `out ${n}`]));
  });
});

describe('order: "output"', () => {
  test("lets items overtake each other inside", async () => {
    const log: string[] = [];
    const result = Yielded(
      [1, 2],
      noted("a", log, (n) => (n === 1 ? 30 : 5)),
      noted("b", log, () => 5),
      { concurrent: 2, order: "output" },
    ).toArray();
    expect(await result).toEqual([1, 2]);
    expect(log).toEqual([
      "a 1 starts",
      "a 2 starts",
      "a 2 ends",
      "b 2 starts",
      "b 2 ends",
      "a 1 ends",
      "b 1 starts",
      "b 1 ends",
    ]);
  });

  test("holds no more than `concurrent` items, those that wait included", async () => {
    const { source, log } = tracked();
    const result = Yielded(
      source,
      Yielded.resolve(Yielded.map((n) => later(n, n === 1 ? 40 : 1))),
      { concurrent: 3, order: "output" },
    );
    const first = result.next();
    await later(undefined, 20);
    expect(log.reads).toBe(3);
    expect(await first).toEqual({ done: false, value: 1 });
    await result.return();
  });
});

describe("the option", () => {
  test("is checked at once", () => {
    const order = "sideways" as IYieldedOrder;
    expect(() => Yielded.compose({ order })).toThrow(RangeError);
    expect(() => Yielded([], { order })).toThrow('but got "sideways"');
    expect(() => Yielded.compose({ order: undefined })).not.toThrow();
  });

  test('is "none" by default', async () => {
    for (const order of [undefined, "none"] as const) {
      const result = Yielded([20, 1], waiting(), { concurrent: 2, order });
      expect(await result.toArray()).toEqual([1, 20]);
    }
  });
});
