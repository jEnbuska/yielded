import { describe, expect, test } from "vitest";
import {
  Yielded,
  type ICreateOperator,
  type IYieldedOrder,
} from "../src/index.ts";
import { gathered, later, range, tracked, trackedAsync } from "./utils.ts";

// The `order` option: which items may overtake which. `compose.test.ts` has
// the default, "unordered".

const wait = (n: number) => later(n, n);
const waitOperator = () => Yielded.map(wait);

/** A mapper that takes `ms(n)` and notes when each item starts and ends. */
function notingOperator(
  name: string,
  log: string[],
  ms: (n: number) => number,
) {
  return Yielded.map(async (n: number) => {
    log.push(`${name} ${n} starts`);
    await later(undefined, ms(n));
    log.push(`${name} ${n} ends`);
    return n;
  });
}

/** A mapper that throws `error` at the item `at`, and gives the others on. */
function failAtItem(at: number, error: unknown) {
  return Yielded.map((n: number) => {
    if (n === at) throw error;
    return n;
  });
}

/** Reads `pipeline` until it fails with `error`, and gives what it gave before that. */
async function givenBefore(error: unknown, pipeline: AsyncIterable<number>) {
  const items: number[] = [];
  const reading = (async () => {
    for await (const item of pipeline) items.push(item);
  })();
  await expect(reading).rejects.toBe(error);
  return items;
}

// In "many-per-step" and "one-per-step" the items come out in the source's
// order.
describe("the orders that keep the source's order", () => {
  describe("items that take different times", () => {
    test("concurrent 3 in many-per-step gives them in the source's order, in a `compose` and outside one", async () => {
      const source = [30, 5, 20, 1, 10];
      const block = Yielded.compose(waitOperator());
      const inBlock = Yielded(source, block, {
        concurrent: [3, "many-per-step"],
      });
      expect(await inBlock.toArray()).toEqual(source);
      const outside = Yielded(source, waitOperator(), {
        concurrent: [3, "many-per-step"],
      });
      expect(await outside.toArray()).toEqual(source);
    });

    test("concurrent 3 in one-per-step gives them in the source's order, in a `compose` and outside one", async () => {
      const source = [30, 5, 20, 1, 10];
      const block = Yielded.compose(waitOperator());
      const inBlock = Yielded(source, block, {
        concurrent: [3, "one-per-step"],
      });
      expect(await inBlock.toArray()).toEqual(source);
      const outside = Yielded(source, waitOperator(), {
        concurrent: [3, "one-per-step"],
      });
      expect(await outside.toArray()).toEqual(source);
    });
  });

  describe("a filter that leaves items out, and a flatMap that gives two for one", () => {
    test("concurrent 3 in many-per-step gives what is left in the source's order", async () => {
      const result = Yielded(
        [30, 5, 20, 1, 10],
        waitOperator(),
        Yielded.filter((n) => later(n !== 20, 30 - n)),
        Yielded.flatMap((n) => [n, -n]),
        { concurrent: [3, "many-per-step"] },
      ).toArray();
      expect(await result).toEqual([30, -30, 5, -5, 1, -1, 10, -10]);
    });

    test("concurrent 3 in one-per-step gives what is left in the source's order", async () => {
      const result = Yielded(
        [30, 5, 20, 1, 10],
        waitOperator(),
        Yielded.filter((n) => later(n !== 20, 30 - n)),
        Yielded.flatMap((n) => [n, -n]),
        { concurrent: [3, "one-per-step"] },
      ).toArray();
      expect(await result).toEqual([30, -30, 5, -5, 1, -1, 10, -10]);
    });
  });

  describe("a callback that throws while an earlier item is in a later callback", () => {
    const error = new Error("2");
    const slowOperator = (ended: number[]) =>
      Yielded.map(async (n: number) => {
        await later(undefined, 20);
        ended.push(n);
        return n;
      });

    test("concurrent 3 in many-per-step gives the error once the earlier item's callback has ended: that item is not given, and the source is closed", async () => {
      const { source, log } = trackedAsync([1, 2, 3, 4, 5, 6, 7, 8]);
      const ended: number[] = [];
      const pipeline = Yielded(
        source,
        failAtItem(2, error),
        slowOperator(ended),
        {
          concurrent: [3, "many-per-step"],
        },
      );
      expect(await givenBefore(error, pipeline)).toEqual([]); // item 1 was in the second callback when item 2 failed
      expect(ended).toEqual([1]); // the error waited for that callback, as it waits for everything to close
      expect(log.closed).toBe(true);
      expect(log.reads).toBeLessThan(8);
    });

    test("concurrent 3 in one-per-step gives the error once the earlier item's callback has ended: that item is not given, and the source is closed", async () => {
      const { source, log } = trackedAsync([1, 2, 3, 4, 5, 6, 7, 8]);
      const ended: number[] = [];
      const pipeline = Yielded(
        source,
        failAtItem(2, error),
        slowOperator(ended),
        {
          concurrent: [3, "one-per-step"],
        },
      );
      expect(await givenBefore(error, pipeline)).toEqual([]); // item 1 was in the second callback when item 2 failed
      expect(ended).toEqual([1]); // the error waited for that callback, as it waits for everything to close
      expect(log.closed).toBe(true);
      expect(log.reads).toBeLessThan(8);
    });
  });

  describe("a callback that rejects beside the item the reader waits for", () => {
    test("concurrent 3 in many-per-step gives its error to the caller", async () => {
      const pipeline = Yielded(
        [1, 2, 3],
        Yielded.map((n) => (n === 2 ? Promise.reject(n) : n)),
        Yielded.map((n) => later(n, 10)),
        { concurrent: [3, "many-per-step"] },
      );
      await expect(pipeline.first()).rejects.toBe(2);
    });

    test("concurrent 3 in one-per-step gives its error to the caller", async () => {
      const pipeline = Yielded(
        [1, 2, 3],
        Yielded.map((n) => (n === 2 ? Promise.reject(n) : n)),
        Yielded.map((n) => later(n, 10)),
        { concurrent: [3, "one-per-step"] },
      );
      await expect(pipeline.first()).rejects.toBe(2);
    });
  });

  // One item at a time gives [1, 2]: it never reads item 3. Here item 3 is
  // read while 1 and 2 are still in the second callback.
  describe("an item read ahead that fails, though `take` had enough without it", () => {
    test("concurrent 4 in many-per-step gives its error to the caller, and closes the source", async () => {
      const { source, log } = tracked(range(Infinity));
      const result = Yielded(
        source,
        failAtItem(3, new Error("read ahead")),
        Yielded.map((n) => later(n, 5)),
        Yielded.take(2),
        { concurrent: [4, "many-per-step"] },
      ).toArray();
      await expect(result).rejects.toThrow("read ahead");
      await later(undefined, 5);
      expect(log.closed).toBe(true);
    });

    test("concurrent 4 in one-per-step gives its error to the caller, and closes the source", async () => {
      const { source, log } = tracked(range(Infinity));
      const result = Yielded(
        source,
        failAtItem(3, new Error("read ahead")),
        Yielded.map((n) => later(n, 5)),
        Yielded.take(2),
        { concurrent: [4, "one-per-step"] },
      ).toArray();
      await expect(result).rejects.toThrow("read ahead");
      await later(undefined, 5);
      expect(log.closed).toBe(true);
    });
  });

  // With one item at a time, nothing after 2 is read.
  describe("an item that would fail, never begun before `take` returned", () => {
    test("concurrent 4 in many-per-step needs neither item 6 nor its error", async () => {
      const { source, log } = tracked(range(Infinity));
      const result = Yielded(
        source,
        failAtItem(6, new Error("never needed")),
        Yielded.map((n) => later(n, 5)),
        Yielded.take(2),
        { concurrent: [4, "many-per-step"] },
      ).toArray();
      expect(await result).toEqual([1, 2]);
      expect(log.closed).toBe(true);
    });

    test("concurrent 4 in many-per-step needs neither item 7 nor its error", async () => {
      const { source, log } = tracked(range(Infinity));
      const result = Yielded(
        source,
        failAtItem(7, new Error("never needed")),
        Yielded.map((n) => later(n, 5)),
        Yielded.take(2),
        { concurrent: [4, "many-per-step"] },
      ).toArray();
      expect(await result).toEqual([1, 2]);
      expect(log.closed).toBe(true);
    });

    test("concurrent 4 in many-per-step needs neither item 8 nor its error", async () => {
      const { source, log } = tracked(range(Infinity));
      const result = Yielded(
        source,
        failAtItem(8, new Error("never needed")),
        Yielded.map((n) => later(n, 5)),
        Yielded.take(2),
        { concurrent: [4, "many-per-step"] },
      ).toArray();
      expect(await result).toEqual([1, 2]);
      expect(log.closed).toBe(true);
    });

    test("concurrent 4 in one-per-step needs neither item 6 nor its error", async () => {
      const { source, log } = tracked(range(Infinity));
      const result = Yielded(
        source,
        failAtItem(6, new Error("never needed")),
        Yielded.map((n) => later(n, 5)),
        Yielded.take(2),
        { concurrent: [4, "one-per-step"] },
      ).toArray();
      expect(await result).toEqual([1, 2]);
      expect(log.closed).toBe(true);
    });

    test("concurrent 4 in one-per-step needs neither item 7 nor its error", async () => {
      const { source, log } = tracked(range(Infinity));
      const result = Yielded(
        source,
        failAtItem(7, new Error("never needed")),
        Yielded.map((n) => later(n, 5)),
        Yielded.take(2),
        { concurrent: [4, "one-per-step"] },
      ).toArray();
      expect(await result).toEqual([1, 2]);
      expect(log.closed).toBe(true);
    });

    test("concurrent 4 in one-per-step needs neither item 8 nor its error", async () => {
      const { source, log } = tracked(range(Infinity));
      const result = Yielded(
        source,
        failAtItem(8, new Error("never needed")),
        Yielded.map((n) => later(n, 5)),
        Yielded.take(2),
        { concurrent: [4, "one-per-step"] },
      ).toArray();
      expect(await result).toEqual([1, 2]);
      expect(log.closed).toBe(true);
    });
  });

  describe("a `take` after a `compose` that awaits", () => {
    test("concurrent 3 in many-per-step closes the source once `take` has enough", async () => {
      const { source, log } = tracked(range(Infinity));
      const result = Yielded(
        source,
        Yielded.compose(Yielded.map((n) => later(n, 5))),
        Yielded.take(2),
        { concurrent: [3, "many-per-step"] },
      );
      expect(await result.toArray()).toEqual([1, 2]);
      expect(log.closed).toBe(true);
      expect(log.reads).toBeLessThanOrEqual(5);
    });

    test("concurrent 3 in one-per-step closes the source once `take` has enough", async () => {
      const { source, log } = tracked(range(Infinity));
      const result = Yielded(
        source,
        Yielded.compose(Yielded.map((n) => later(n, 5))),
        Yielded.take(2),
        { concurrent: [3, "one-per-step"] },
      );
      expect(await result.toArray()).toEqual([1, 2]);
      expect(log.closed).toBe(true);
      expect(log.reads).toBeLessThanOrEqual(5);
    });
  });

  describe("an abort while the items are in the first callback", () => {
    test("concurrent 3 in many-per-step calls no callback after it", async () => {
      const controller = new AbortController();
      const log: string[] = [];
      const result = Yielded(
        [1, 2, 3, 4],
        notingOperator("a", log, () => 20),
        notingOperator("b", log, () => 20),
        { concurrent: [3, "many-per-step"], signal: controller.signal },
      ).toArray();
      setTimeout(() => controller.abort("enough"), 5);
      await expect(result).rejects.toBe("enough");
      await later(undefined, 40);
      expect(log.filter((line) => line.startsWith("b"))).toEqual([]);
    });

    test("concurrent 3 in one-per-step calls no callback after it", async () => {
      const controller = new AbortController();
      const log: string[] = [];
      const result = Yielded(
        [1, 2, 3, 4],
        notingOperator("a", log, () => 20),
        notingOperator("b", log, () => 20),
        { concurrent: [3, "one-per-step"], signal: controller.signal },
      ).toArray();
      setTimeout(() => controller.abort("enough"), 5);
      await expect(result).rejects.toBe("enough");
      await later(undefined, 40);
      expect(log.filter((line) => line.startsWith("b"))).toEqual([]);
    });
  });

  describe("an operator that holds its items to the end of the source", () => {
    const gatherOperator = () =>
      Yielded.compose(
        Yielded.map((n: number) => n),
        gathered<number>(),
      );

    test("concurrent 3 in many-per-step gives what it holds when the source ends, and nothing for no items", async () => {
      const held = Yielded([1, 2, 3], gatherOperator(), {
        concurrent: [3, "many-per-step"],
      });
      expect(await held.toArray()).toEqual([[1, 2, 3]]);
      const none = Yielded([], gatherOperator(), {
        concurrent: [3, "many-per-step"],
      });
      expect(await none.toArray()).toEqual([]);
    });

    test("concurrent 3 in one-per-step gives what it holds when the source ends, and nothing for no items", async () => {
      const held = Yielded([1, 2, 3], gatherOperator(), {
        concurrent: [3, "one-per-step"],
      });
      expect(await held.toArray()).toEqual([[1, 2, 3]]);
      const none = Yielded([], gatherOperator(), {
        concurrent: [3, "one-per-step"],
      });
      expect(await none.toArray()).toEqual([]);
    });
  });

  describe("a `compose` in a `compose`", () => {
    test("concurrent 3 in many-per-step works in itself, with a Promise, and from the beginning each time", async () => {
      const source = [12, 3, 8, 1];
      const inner = Yielded.compose(waitOperator());
      const outer = Yielded.compose(inner, waitOperator());
      const first = Yielded(source, outer, {
        concurrent: [3, "many-per-step"],
      });
      expect(await first.toArray()).toEqual(source);
      const again = Yielded(source, outer, {
        concurrent: [3, "many-per-step"],
      });
      expect(await again.toArray()).toEqual(source);
      const resolved = Yielded.compose(Yielded.map(wait));
      const withPromise = Yielded(source, resolved, {
        concurrent: [3, "many-per-step"],
      });
      expect(await withPromise.toArray()).toEqual(source);
    });

    test("concurrent 3 in one-per-step works in itself, with a Promise, and from the beginning each time", async () => {
      const source = [12, 3, 8, 1];
      const inner = Yielded.compose(waitOperator());
      const outer = Yielded.compose(inner, waitOperator());
      const first = Yielded(source, outer, {
        concurrent: [3, "one-per-step"],
      });
      expect(await first.toArray()).toEqual(source);
      const again = Yielded(source, outer, {
        concurrent: [3, "one-per-step"],
      });
      expect(await again.toArray()).toEqual(source);
      const resolved = Yielded.compose(Yielded.map(wait));
      const withPromise = Yielded(source, resolved, {
        concurrent: [3, "one-per-step"],
      });
      expect(await withPromise.toArray()).toEqual(source);
    });
  });

  describe("a slow source", () => {
    const slowSource = async function* (log: string[]) {
      for (const n of [1, 2, 3]) {
        await later(undefined, 30);
        log.push(`read ${n}`);
        yield n;
      }
    };

    test("concurrent 3 in many-per-step gives an item that is ready before the next one is read", async () => {
      const log: string[] = [];
      await Yielded(
        slowSource(log),
        Yielded.map((n) => later(n, 2)),
        { concurrent: [3, "many-per-step"] },
      ).forEach((n) => log.push(`out ${n}`));
      expect(log).toEqual([
        "read 1",
        "out 1",
        "read 2",
        "out 2",
        "read 3",
        "out 3",
      ]);
    });

    test("concurrent 3 in one-per-step gives an item that is ready before the next one is read", async () => {
      const log: string[] = [];
      await Yielded(
        slowSource(log),
        Yielded.map((n) => later(n, 2)),
        { concurrent: [3, "one-per-step"] },
      ).forEach((n) => log.push(`out ${n}`));
      expect(log).toEqual([
        "read 1",
        "out 1",
        "read 2",
        "out 2",
        "read 3",
        "out 3",
      ]);
    });
  });
});

// In "many-per-step" and "one-per-step" no item overtakes another anywhere,
// so an operator that counts or compares its items gives what it gives with
// one item at a time.
describe("the orders where nothing overtakes", () => {
  const source = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  const unevenOperator = (): ICreateOperator<any> =>
    Yielded.map((n) => later(n, (Number(n) * 7) % 10)); // later items are often quicker than earlier ones

  describe("take, between two operators that take uneven times", () => {
    test("concurrent 4 in many-per-step gives what one item at a time gives", async () => {
      const alone = Yielded(
        source,
        unevenOperator(),
        Yielded.take(4),
        unevenOperator(),
      );
      const result = Yielded(
        source,
        unevenOperator(),
        Yielded.take(4),
        unevenOperator(),
        {
          concurrent: [4, "many-per-step"],
        },
      );
      expect(await result.toArray()).toEqual(await alone.toArray());
    });

    test("concurrent 4 in one-per-step gives what one item at a time gives", async () => {
      const alone = Yielded(
        source,
        unevenOperator(),
        Yielded.take(4),
        unevenOperator(),
      );
      const result = Yielded(
        source,
        unevenOperator(),
        Yielded.take(4),
        unevenOperator(),
        {
          concurrent: [4, "one-per-step"],
        },
      );
      expect(await result.toArray()).toEqual(await alone.toArray());
    });
  });

  describe("drop, between two operators that take uneven times", () => {
    test("concurrent 4 in many-per-step gives what one item at a time gives", async () => {
      const alone = Yielded(
        source,
        unevenOperator(),
        Yielded.drop(4),
        unevenOperator(),
      );
      const result = Yielded(
        source,
        unevenOperator(),
        Yielded.drop(4),
        unevenOperator(),
        {
          concurrent: [4, "many-per-step"],
        },
      );
      expect(await result.toArray()).toEqual(await alone.toArray());
    });

    test("concurrent 4 in one-per-step gives what one item at a time gives", async () => {
      const alone = Yielded(
        source,
        unevenOperator(),
        Yielded.drop(4),
        unevenOperator(),
      );
      const result = Yielded(
        source,
        unevenOperator(),
        Yielded.drop(4),
        unevenOperator(),
        {
          concurrent: [4, "one-per-step"],
        },
      );
      expect(await result.toArray()).toEqual(await alone.toArray());
    });
  });

  describe("dropLast, between two operators that take uneven times", () => {
    test("concurrent 4 in many-per-step gives what one item at a time gives", async () => {
      const alone = Yielded(
        source,
        unevenOperator(),
        Yielded.dropLast(4),
        unevenOperator(),
      );
      const result = Yielded(
        source,
        unevenOperator(),
        Yielded.dropLast(4),
        unevenOperator(),
        {
          concurrent: [4, "many-per-step"],
        },
      );
      expect(await result.toArray()).toEqual(await alone.toArray());
    });

    test("concurrent 4 in one-per-step gives what one item at a time gives", async () => {
      const alone = Yielded(
        source,
        unevenOperator(),
        Yielded.dropLast(4),
        unevenOperator(),
      );
      const result = Yielded(
        source,
        unevenOperator(),
        Yielded.dropLast(4),
        unevenOperator(),
        {
          concurrent: [4, "one-per-step"],
        },
      );
      expect(await result.toArray()).toEqual(await alone.toArray());
    });
  });

  describe("a mapper that uses the index, between two operators that take uneven times", () => {
    const indexOperator = () =>
      Yielded.map((n: number, index) => n * 10 + index);

    test("concurrent 4 in many-per-step gives what one item at a time gives", async () => {
      const alone = Yielded(
        source,
        unevenOperator(),
        indexOperator(),
        unevenOperator(),
      );
      const result = Yielded(
        source,
        unevenOperator(),
        indexOperator(),
        unevenOperator(),
        {
          concurrent: [4, "many-per-step"],
        },
      );
      expect(await result.toArray()).toEqual(await alone.toArray());
    });

    test("concurrent 4 in one-per-step gives what one item at a time gives", async () => {
      const alone = Yielded(
        source,
        unevenOperator(),
        indexOperator(),
        unevenOperator(),
      );
      const result = Yielded(
        source,
        unevenOperator(),
        indexOperator(),
        unevenOperator(),
        {
          concurrent: [4, "one-per-step"],
        },
      );
      expect(await result.toArray()).toEqual(await alone.toArray());
    });
  });

  describe("mapPairwise, between two operators that take uneven times", () => {
    const differenceOperator = () =>
      Yielded.mapPairwise((a: number, b: number) => a - b);

    test("concurrent 4 in many-per-step gives what one item at a time gives", async () => {
      const alone = Yielded(
        source,
        unevenOperator(),
        differenceOperator(),
        unevenOperator(),
      );
      const result = Yielded(
        source,
        unevenOperator(),
        differenceOperator(),
        unevenOperator(),
        {
          concurrent: [4, "many-per-step"],
        },
      );
      expect(await result.toArray()).toEqual(await alone.toArray());
    });

    test("concurrent 4 in one-per-step gives what one item at a time gives", async () => {
      const alone = Yielded(
        source,
        unevenOperator(),
        differenceOperator(),
        unevenOperator(),
      );
      const result = Yielded(
        source,
        unevenOperator(),
        differenceOperator(),
        unevenOperator(),
        {
          concurrent: [4, "one-per-step"],
        },
      );
      expect(await result.toArray()).toEqual(await alone.toArray());
    });
  });

  describe("flatMap, between two operators that take uneven times", () => {
    const tripleOperator = () => Yielded.flatMap((n: number) => [n, n, n]);

    test("concurrent 4 in many-per-step gives what one item at a time gives", async () => {
      const alone = Yielded(
        source,
        unevenOperator(),
        tripleOperator(),
        unevenOperator(),
      );
      const result = Yielded(
        source,
        unevenOperator(),
        tripleOperator(),
        unevenOperator(),
        {
          concurrent: [4, "many-per-step"],
        },
      );
      expect(await result.toArray()).toEqual(await alone.toArray());
    });

    test("concurrent 4 in one-per-step gives what one item at a time gives", async () => {
      const alone = Yielded(
        source,
        unevenOperator(),
        tripleOperator(),
        unevenOperator(),
      );
      const result = Yielded(
        source,
        unevenOperator(),
        tripleOperator(),
        unevenOperator(),
        {
          concurrent: [4, "one-per-step"],
        },
      );
      expect(await result.toArray()).toEqual(await alone.toArray());
    });
  });

  describe("an awaited filter after a filter, between two operators that take uneven times", () => {
    const twoFilters = () =>
      Yielded.compose(
        Yielded.filter((n: number) => n !== 2),
        Yielded.filter((n) => later(n % 3 !== 0, 9 - n)),
      );

    test("concurrent 4 in many-per-step gives what one item at a time gives", async () => {
      const alone = Yielded(
        source,
        unevenOperator(),
        twoFilters(),
        unevenOperator(),
      );
      const result = Yielded(
        source,
        unevenOperator(),
        twoFilters(),
        unevenOperator(),
        {
          concurrent: [4, "many-per-step"],
        },
      );
      expect(await result.toArray()).toEqual(await alone.toArray());
    });

    test("concurrent 4 in one-per-step gives what one item at a time gives", async () => {
      const alone = Yielded(
        source,
        unevenOperator(),
        twoFilters(),
        unevenOperator(),
      );
      const result = Yielded(
        source,
        unevenOperator(),
        twoFilters(),
        unevenOperator(),
        {
          concurrent: [4, "one-per-step"],
        },
      );
      expect(await result.toArray()).toEqual(await alone.toArray());
    });
  });

  describe("two operators whose later items are quicker", () => {
    test("concurrent 4 in many-per-step calls the callbacks of each operator in the source's order", async () => {
      const log: string[] = [];
      await Yielded(
        [1, 2, 3, 4],
        notingOperator("a", log, (n) => 12 - n * 3),
        notingOperator("b", log, (n) => 12 - n * 3),
        { concurrent: [4, "many-per-step"] },
      ).consume();
      for (const name of ["a", "b"]) {
        expect(
          log.filter(
            (line) => line.startsWith(name) && line.endsWith("starts"),
          ),
        ).toEqual([1, 2, 3, 4].map((n) => `${name} ${n} starts`));
      }
    });

    test("concurrent 4 in one-per-step calls the callbacks of each operator in the source's order", async () => {
      const log: string[] = [];
      await Yielded(
        [1, 2, 3, 4],
        notingOperator("a", log, (n) => 12 - n * 3),
        notingOperator("b", log, (n) => 12 - n * 3),
        { concurrent: [4, "one-per-step"] },
      ).consume();
      for (const name of ["a", "b"]) {
        expect(
          log.filter(
            (line) => line.startsWith(name) && line.endsWith("starts"),
          ),
        ).toEqual([1, 2, 3, 4].map((n) => `${name} ${n} starts`));
      }
    });
  });
});

describe("an operator that returns, in the orders where nothing overtakes", () => {
  describe("take, with more items at once than it takes", () => {
    test("concurrent 5 in many-per-step: take(1) gives the first item, and the source is closed", async () => {
      const { source, log } = tracked(range(Infinity));
      const result = Yielded(
        source,
        Yielded.map((n) => later(n, 9 - n)),
        Yielded.take(1),
        { concurrent: [5, "many-per-step"] },
      );
      expect(await result.toArray()).toEqual([1]);
      expect(log.closed).toBe(true);
    });

    test("concurrent 5 in many-per-step: take(2) gives the first two items, and the source is closed", async () => {
      const { source, log } = tracked(range(Infinity));
      const result = Yielded(
        source,
        Yielded.map((n) => later(n, 9 - n)),
        Yielded.take(2),
        { concurrent: [5, "many-per-step"] },
      );
      expect(await result.toArray()).toEqual([1, 2]);
      expect(log.closed).toBe(true);
    });

    test("concurrent 5 in many-per-step: take(3) gives the first three items, and the source is closed", async () => {
      const { source, log } = tracked(range(Infinity));
      const result = Yielded(
        source,
        Yielded.map((n) => later(n, 9 - n)),
        Yielded.take(3),
        { concurrent: [5, "many-per-step"] },
      );
      expect(await result.toArray()).toEqual([1, 2, 3]);
      expect(log.closed).toBe(true);
    });

    test("concurrent 5 in many-per-step: take(4) gives the first four items, and the source is closed", async () => {
      const { source, log } = tracked(range(Infinity));
      const result = Yielded(
        source,
        Yielded.map((n) => later(n, 9 - n)),
        Yielded.take(4),
        { concurrent: [5, "many-per-step"] },
      );
      expect(await result.toArray()).toEqual([1, 2, 3, 4]);
      expect(log.closed).toBe(true);
    });

    test("concurrent 5 in many-per-step: take(5) gives the first five items, and the source is closed", async () => {
      const { source, log } = tracked(range(Infinity));
      const result = Yielded(
        source,
        Yielded.map((n) => later(n, 9 - n)),
        Yielded.take(5),
        { concurrent: [5, "many-per-step"] },
      );
      expect(await result.toArray()).toEqual([1, 2, 3, 4, 5]);
      expect(log.closed).toBe(true);
    });

    test("concurrent 5 in one-per-step: take(1) gives the first item, and the source is closed", async () => {
      const { source, log } = tracked(range(Infinity));
      const result = Yielded(
        source,
        Yielded.map((n) => later(n, 9 - n)),
        Yielded.take(1),
        { concurrent: [5, "one-per-step"] },
      );
      expect(await result.toArray()).toEqual([1]);
      expect(log.closed).toBe(true);
    });

    test("concurrent 5 in one-per-step: take(2) gives the first two items, and the source is closed", async () => {
      const { source, log } = tracked(range(Infinity));
      const result = Yielded(
        source,
        Yielded.map((n) => later(n, 9 - n)),
        Yielded.take(2),
        { concurrent: [5, "one-per-step"] },
      );
      expect(await result.toArray()).toEqual([1, 2]);
      expect(log.closed).toBe(true);
    });

    test("concurrent 5 in one-per-step: take(3) gives the first three items, and the source is closed", async () => {
      const { source, log } = tracked(range(Infinity));
      const result = Yielded(
        source,
        Yielded.map((n) => later(n, 9 - n)),
        Yielded.take(3),
        { concurrent: [5, "one-per-step"] },
      );
      expect(await result.toArray()).toEqual([1, 2, 3]);
      expect(log.closed).toBe(true);
    });

    test("concurrent 5 in one-per-step: take(4) gives the first four items, and the source is closed", async () => {
      const { source, log } = tracked(range(Infinity));
      const result = Yielded(
        source,
        Yielded.map((n) => later(n, 9 - n)),
        Yielded.take(4),
        { concurrent: [5, "one-per-step"] },
      );
      expect(await result.toArray()).toEqual([1, 2, 3, 4]);
      expect(log.closed).toBe(true);
    });

    test("concurrent 5 in one-per-step: take(5) gives the first five items, and the source is closed", async () => {
      const { source, log } = tracked(range(Infinity));
      const result = Yielded(
        source,
        Yielded.map((n) => later(n, 9 - n)),
        Yielded.take(5),
        { concurrent: [5, "one-per-step"] },
      );
      expect(await result.toArray()).toEqual([1, 2, 3, 4, 5]);
      expect(log.closed).toBe(true);
    });
  });

  describe("one of the caller's own that gives item 2 on and returns", () => {
    /** Every item a copy of it reads goes to `taken`. */
    const returnAtTwoOperator =
      (taken: number[]): ICreateOperator<number> =>
      () => {
        let isDone = false;
        return {
          run: async function* () {
            while (!isDone) {
              const data = yield { type: "READ" };
              taken.push(data);
              if (data !== 2) continue;
              isDone = true;
              yield { type: "WRITE", data };
            }
          },
        };
      };

    test("concurrent 3 in many-per-step gives its copies that wait for an item none", async () => {
      const taken: number[] = [];
      const { source, log } = tracked(range(Infinity));
      const result = Yielded(
        source,
        Yielded.map((n) => later(n, 5)),
        returnAtTwoOperator(taken),
        { concurrent: [3, "many-per-step"] },
      );
      expect(await result.toArray()).toEqual([2]);
      expect(log.closed).toBe(true);
      expect(taken.filter((n) => n > 3)).toEqual([]); // no item after the one it returned at is given to a copy that waited
    });

    test("concurrent 3 in one-per-step gives its copies that wait for an item none", async () => {
      const taken: number[] = [];
      const { source, log } = tracked(range(Infinity));
      const result = Yielded(
        source,
        Yielded.map((n) => later(n, 5)),
        returnAtTwoOperator(taken),
        { concurrent: [3, "one-per-step"] },
      );
      expect(await result.toArray()).toEqual([2]);
      expect(log.closed).toBe(true);
      expect(taken.filter((n) => n > 3)).toEqual([]); // no item after the one it returned at is given to a copy that waited
    });
  });
});

describe("an operator of the caller's own that returns once its copies have been given two items", () => {
  /** Notes in `events` each item a copy of it is given, and when the copy with the second item returns. */
  const returnAfterTwoOperator =
    (events: string[], maxConcurrent?: number): ICreateOperator<number> =>
    () => {
      let given = 0;
      return {
        maxConcurrent,
        run: async function* () {
          while (true) {
            const item = yield { type: "READ" };
            events.push(`given ${item}`);
            const isSecond = ++given === 2;
            yield { type: "WRITE", data: item };
            if (!isSecond) continue;
            events.push("returned");
            return;
          }
        },
      };
    };
  const givenAfterItReturned = (events: string[]) =>
    events.slice(events.indexOf("returned") + 1);

  describe("with one generator, it is given no item after it has returned", () => {
    test("one item at a time", async () => {
      const events: string[] = [];
      const { source, log } = tracked(range(Infinity));
      const result = Yielded(source, returnAfterTwoOperator(events));
      expect(await result.toArray()).toEqual([1, 2]);
      expect(givenAfterItReturned(events)).toEqual([]);
      expect(log.closed).toBe(true);
    });

    test("with concurrent 3 in one-per-step", async () => {
      const events: string[] = [];
      const { source, log } = tracked(range(Infinity));
      const result = Yielded(source, returnAfterTwoOperator(events), {
        concurrent: [3, "one-per-step"],
      });
      expect(await result.toArray()).toEqual([1, 2]);
      expect(givenAfterItReturned(events)).toEqual([]);
      expect(log.closed).toBe(true);
    });
  });

  describe("with three copies, one more item reaches another copy before the pipeline has heard of the return", () => {
    test("with concurrent 3 in many-per-step", async () => {
      const events: string[] = [];
      const { source, log } = tracked(range(Infinity));
      const result = Yielded(source, returnAfterTwoOperator(events), {
        concurrent: 3,
      });
      expect(await result.toArray()).toEqual([1, 2, 3]);
      expect(givenAfterItReturned(events)).toEqual(["given 3"]);
      expect(log.closed).toBe(true);
    });

    test("with concurrent 3 in unordered", async () => {
      const events: string[] = [];
      const { source, log } = tracked(range(Infinity));
      const result = Yielded(source, returnAfterTwoOperator(events), {
        concurrent: [3, "unordered"],
      });
      expect(await result.toArray()).toEqual([1, 2, 3]);
      expect(givenAfterItReturned(events)).toEqual(["given 3"]);
      expect(log.closed).toBe(true);
    });
  });

  describe("with maxConcurrent 1, it is given no item after it has returned", () => {
    test("with concurrent 3 in many-per-step", async () => {
      const events: string[] = [];
      const { source, log } = tracked(range(Infinity));
      const result = Yielded(source, returnAfterTwoOperator(events, 1), {
        concurrent: 3,
      });
      expect(await result.toArray()).toEqual([1, 2]);
      expect(givenAfterItReturned(events)).toEqual([]);
      expect(log.closed).toBe(true);
    });

    test("with concurrent 3 in unordered", async () => {
      const events: string[] = [];
      const { source, log } = tracked(range(Infinity));
      const result = Yielded(source, returnAfterTwoOperator(events, 1), {
        concurrent: [3, "unordered"],
      });
      expect(await result.toArray()).toEqual([1, 2]);
      expect(givenAfterItReturned(events)).toEqual([]);
      expect(log.closed).toBe(true);
    });
  });
});

describe('order: "many-per-step"', () => {
  test("has several items in one operator, and none goes on before an earlier one", async () => {
    const log: string[] = [];
    const result = Yielded(
      [1, 2, 3],
      notingOperator("a", log, (n) => [30, 5, 15][n - 1]!),
      notingOperator("b", log, () => 5),
      { concurrent: [3, "many-per-step"] },
    ).toArray();
    expect(await result).toEqual([1, 2, 3]);
    expect(log.slice(0, 6)).toEqual([
      "a 1 starts",
      "a 2 starts",
      "a 3 starts",
      "a 2 ends",
      "a 3 ends",
      "a 1 ends",
    ]);
    expect(log.slice(6, 9)).toEqual(["b 1 starts", "b 2 starts", "b 3 starts"]);
  });

  test("an answer that is there at once waits for an earlier one that isn't", async () => {
    const log: number[] = [];
    const cached = (n: number) => (n === 1 ? later(n, 20) : n);
    const result = Yielded(
      [1, 2, 3],
      Yielded.map(cached),
      Yielded.filter((n) => cached(n)),
      Yielded.tap((n) => log.push(n)),
      { concurrent: [3, "many-per-step"] },
    ).toArray();
    expect(await result).toEqual([1, 2, 3]);
    expect(log).toEqual([1, 2, 3]);
  });

  test("has no more than `concurrent` at work, also when one gives many", async () => {
    for (const concurrent of [2, 3, 4]) {
      const running = { now: 0, most: 0 };
      const result = Yielded(
        [1, 2, 3],
        waitOperator(),
        Yielded.flatMap((n) => [n, n, n, n]),
        Yielded.map(async (n) => {
          running.most = Math.max(running.most, ++running.now);
          await later(undefined, 4);
          running.now--;
          return n;
        }),
        { concurrent: [concurrent, "many-per-step"] },
      ).toArray();
      expect(await result).toEqual([1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3]);
      expect(running.most).toBe(concurrent);
    }
  });

  test("an operator has a copy for each of its concurrent, whatever it gets", async () => {
    let copies = 0;
    const copyCountingOperator: ICreateOperator<number> = () => ({
      run: async function* () {
        copies++;
        while (true) yield { type: "WRITE", data: yield { type: "READ" } };
      },
    });
    const source = [1, 2, 3, 4, 5, 6, 7, 8];
    await Yielded(source, copyCountingOperator, waitOperator(), {
      concurrent: [8, "many-per-step"],
    }).consume();
    // They are all started before the first item is read.
    expect(copies).toBe(8);
    copies = 0;
    await Yielded([1], copyCountingOperator, {
      concurrent: [8, "many-per-step"],
    }).consume();
    expect(copies).toBe(8);
    // With one item at a time there is one.
    copies = 0;
    await Yielded(source, copyCountingOperator, waitOperator()).consume();
    expect(copies).toBe(1);
  });
});

describe('order: "one-per-step"', () => {
  const step = (name: string, log: string[]) =>
    notingOperator(name, log, () => 10);

  test("has one item in each operator, as on an assembly line", async () => {
    const log: string[] = [];
    await Yielded([1, 2, 3], step("a", log), step("b", log), step("c", log), {
      concurrent: [3, "one-per-step"],
    }).consume();
    const starts = log.filter((line) => line.endsWith("starts"));
    expect(starts).toEqual([
      "a 1 starts",
      "b 1 starts",
      "a 2 starts",
      "c 1 starts",
      "b 2 starts",
      "a 3 starts",
      "c 2 starts",
      "b 3 starts",
      "c 3 starts",
    ]);
    for (const name of ["a", "b", "c"]) {
      const own = log.filter((line) => line.startsWith(name));
      expect(own).toEqual(
        [1, 2, 3].flatMap((n) => [`${name} ${n} starts`, `${name} ${n} ends`]),
      );
    }
  });

  test("works on as many as it has operators, or fewer if the count is", async () => {
    const run = async (count: number) => {
      const running = { now: 0, most: 0 };
      const work = () =>
        Yielded.map(async (n: number) => {
          running.most = Math.max(running.most, ++running.now);
          await later(undefined, 5);
          running.now--;
          return n;
        });
      await Yielded([1, 2, 3, 4, 5, 6], work(), work(), work(), work(), {
        concurrent: [count, "one-per-step"],
      }).consume();
      return running.most;
    };
    expect(await run(50)).toBe(4);
    expect(await run(4)).toBe(4);
    expect(await run(2)).toBe(2);
    expect(await run(1)).toBe(1);
  });

  test("an operator holds its item until the next one is free", async () => {
    const { source, log } = tracked(range(Infinity));
    const pipeline = Yielded(
      source,
      Yielded.map((n) => n),
      Yielded.map((n) => later(n, 30)),
      { concurrent: [2, "one-per-step"] },
    );
    const first = pipeline.next();
    await later(undefined, 10);
    // 1 is in the second operator, and 2 waits for it in the first.
    expect(log.reads).toBe(2);
    expect(await first).toEqual({ done: false, value: 1 });
    await pipeline.return();
    expect(log.closed).toBe(true);
  });
});

describe("two blocks in a pipeline that keeps the source's order", () => {
  const source = Array.from({ length: 15 }, (_, n) => n);
  const unevenOperator = (by: number) =>
    Yielded.map((n: number) => later(n, (n * by) % 9));
  const block = () => Yielded.compose(unevenOperator(5), unevenOperator(2));

  test("concurrent 2 in many-per-step keeps the items and their order", async () => {
    const result = Yielded(source, unevenOperator(7), block(), block(), {
      concurrent: [2, "many-per-step"],
    });
    expect(await result.toArray()).toEqual(source);
  });

  test("concurrent 5 in many-per-step keeps the items and their order", async () => {
    const result = Yielded(source, unevenOperator(7), block(), block(), {
      concurrent: [5, "many-per-step"],
    });
    expect(await result.toArray()).toEqual(source);
  });

  test("concurrent 2 in one-per-step keeps the items and their order", async () => {
    const result = Yielded(source, unevenOperator(7), block(), block(), {
      concurrent: [2, "one-per-step"],
    });
    expect(await result.toArray()).toEqual(source);
  });

  test("concurrent 5 in one-per-step keeps the items and their order", async () => {
    const result = Yielded(source, unevenOperator(7), block(), block(), {
      concurrent: [5, "one-per-step"],
    });
    expect(await result.toArray()).toEqual(source);
  });
});

describe('order: "unordered"', () => {
  // A block in it has one item at a time: each runner has its own copy of
  // it, and a count above 1 throws there.
  test("loses no item with blocks in it", async () => {
    {
      const items = Array.from({ length: 20 }, (_, n) => n);
      // Slow, so that an item comes while the block is busy with others.
      const slowSource = async function* () {
        for (const item of items) {
          await later(undefined, 2);
          yield item;
        }
      };
      const unevenOperator = (by: number) =>
        Yielded.map((n: number) => later(n, (n * by) % 9));
      const innerBlock = () =>
        Yielded.compose(
          unevenOperator(5),
          Yielded.map((n) => later(n, (n * 2) % 7)),
        );
      for (const concurrent of [2, 4]) {
        const result = await Yielded(
          slowSource(),
          innerBlock(),
          unevenOperator(7),
          innerBlock(),
          {
            concurrent: [concurrent, "unordered"],
          },
        ).toArray();
        expect(result.toSorted((a, b) => a - b)).toEqual(items);
      }
    }
  });
});

describe("a block whose last operator gives a Promise", () => {
  const source = Array.from({ length: 12 }, (_, n) => n);
  const block = () =>
    Yielded.compose(
      Yielded.map((n: number) => later(n, (n * 5) % 7)), // What the block gives is awaited in it, before it gives it on.
      Yielded.map((n) => later(n, (n * 3) % 8)),
    );

  test("concurrent 2 in many-per-step awaits what it gives while the items in it go on", async () => {
    const result = await Yielded(source, block(), { concurrent: 2 }).toArray();
    expect(result.toSorted((a, b) => a - b)).toEqual(source);
  });

  test("concurrent 3 in one-per-step awaits what it gives while the items in it go on", async () => {
    const result = await Yielded(source, block(), {
      concurrent: [3, "one-per-step"],
    }).toArray();
    expect(result.toSorted((a, b) => a - b)).toEqual(source);
  });

  test("concurrent 3 in unordered awaits what it gives while the items in it go on", async () => {
    const result = await Yielded(source, block(), {
      concurrent: [3, "unordered"],
    }).toArray();
    expect(result.toSorted((a, b) => a - b)).toEqual(source);
  });
});

describe("batch and takeWhile need their items one at a time", () => {
  const source = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  const pairs = [[1, 2], [3, 4], [5, 6], [7, 8], [9]];
  const unevenOperator = (): ICreateOperator<any> =>
    Yielded.map((n: number) => later(n, (n * 7) % 10)); // later items are often quicker than earlier ones
  const inPairs = () => Yielded.batch((group: number[]) => group.length < 2);
  const upToFive = () => Yielded.takeWhile((n: number) => n !== 5);

  /** Counts how many calls of `call` run at once. */
  const callCounter = () => {
    const running = { now: 0, most: 0 };
    const call = async <T>(answer: T) => {
      running.most = Math.max(running.most, ++running.now);
      await later(undefined, 4);
      running.now--;
      return answer;
    };
    return { running, call };
  };

  describe("batch", () => {
    describe("between two operators that take uneven times", () => {
      test("with no concurrent it gives what one item at a time gives", async () => {
        const alone = Yielded(
          source,
          unevenOperator(),
          inPairs(),
          unevenOperator(),
        );
        const result = Yielded(
          source,
          unevenOperator(),
          inPairs(),
          unevenOperator(),
          {
            concurrent: undefined,
          },
        );
        expect(await result.toArray()).toEqual(await alone.toArray());
      });

      test("concurrent 1 gives what one item at a time gives", async () => {
        const alone = Yielded(
          source,
          unevenOperator(),
          inPairs(),
          unevenOperator(),
        );
        const result = Yielded(
          source,
          unevenOperator(),
          inPairs(),
          unevenOperator(),
          {
            concurrent: 1,
          },
        );
        expect(await result.toArray()).toEqual(await alone.toArray());
      });

      test("concurrent 1 in one-per-step gives what one item at a time gives", async () => {
        const alone = Yielded(
          source,
          unevenOperator(),
          inPairs(),
          unevenOperator(),
        );
        const result = Yielded(
          source,
          unevenOperator(),
          inPairs(),
          unevenOperator(),
          {
            concurrent: [1, "one-per-step"],
          },
        );
        expect(await result.toArray()).toEqual(await alone.toArray());
      });

      test("concurrent 3 in one-per-step gives what one item at a time gives", async () => {
        const alone = Yielded(
          source,
          unevenOperator(),
          inPairs(),
          unevenOperator(),
        );
        const result = Yielded(
          source,
          unevenOperator(),
          inPairs(),
          unevenOperator(),
          {
            concurrent: [3, "one-per-step"],
          },
        );
        expect(await result.toArray()).toEqual(await alone.toArray());
      });

      test("concurrent 2 alone, which is many-per-step, gives what one item at a time gives", async () => {
        const alone = Yielded(
          source,
          unevenOperator(),
          inPairs(),
          unevenOperator(),
        );
        const result = Yielded(
          source,
          unevenOperator(),
          inPairs(),
          unevenOperator(),
          {
            concurrent: 2,
          },
        );
        expect(await result.toArray()).toEqual(await alone.toArray());
      });

      test("concurrent 2 in many-per-step gives what one item at a time gives", async () => {
        const alone = Yielded(
          source,
          unevenOperator(),
          inPairs(),
          unevenOperator(),
        );
        const result = Yielded(
          source,
          unevenOperator(),
          inPairs(),
          unevenOperator(),
          {
            concurrent: [2, "many-per-step"],
          },
        );
        expect(await result.toArray()).toEqual(await alone.toArray());
      });

      test("concurrent 4 in many-per-step gives what one item at a time gives", async () => {
        const alone = Yielded(
          source,
          unevenOperator(),
          inPairs(),
          unevenOperator(),
        );
        const result = Yielded(
          source,
          unevenOperator(),
          inPairs(),
          unevenOperator(),
          {
            concurrent: [4, "many-per-step"],
          },
        );
        expect(await result.toArray()).toEqual(await alone.toArray());
      });
    });

    test("concurrent 3 in many-per-step runs it in a `compose` as outside one", async () => {
      const inCompose = Yielded.compose(Yielded.compose(inPairs()));
      const alone = Yielded(source, unevenOperator(), inPairs());
      const expected = await alone.toArray();
      for (const operator of [inPairs(), inCompose]) {
        const result = Yielded(source, unevenOperator(), operator, {
          concurrent: [3, "many-per-step"],
        });
        expect(await result.toArray()).toEqual(expected);
      }
    });

    test("concurrent 3 in unordered runs it on the items as they arrive, in a `compose` too", async () => {
      const inCompose = Yielded.compose(Yielded.compose(inPairs()));
      for (const operator of [inPairs(), inCompose]) {
        const result = Yielded(source, unevenOperator(), operator, {
          concurrent: [3, "unordered"],
        });
        const items = (await result.toArray()).flat();
        expect(new Set(items).size).toBe(items.length); // each item of the source at most once
        expect(source).toEqual(expect.arrayContaining(items));
      }
    });
  });

  describe("takeWhile", () => {
    describe("between two operators that take uneven times", () => {
      test("with no concurrent it gives what one item at a time gives", async () => {
        const alone = Yielded(
          source,
          unevenOperator(),
          upToFive(),
          unevenOperator(),
        );
        const result = Yielded(
          source,
          unevenOperator(),
          upToFive(),
          unevenOperator(),
          {
            concurrent: undefined,
          },
        );
        expect(await result.toArray()).toEqual(await alone.toArray());
      });

      test("concurrent 1 gives what one item at a time gives", async () => {
        const alone = Yielded(
          source,
          unevenOperator(),
          upToFive(),
          unevenOperator(),
        );
        const result = Yielded(
          source,
          unevenOperator(),
          upToFive(),
          unevenOperator(),
          {
            concurrent: 1,
          },
        );
        expect(await result.toArray()).toEqual(await alone.toArray());
      });

      test("concurrent 1 in one-per-step gives what one item at a time gives", async () => {
        const alone = Yielded(
          source,
          unevenOperator(),
          upToFive(),
          unevenOperator(),
        );
        const result = Yielded(
          source,
          unevenOperator(),
          upToFive(),
          unevenOperator(),
          {
            concurrent: [1, "one-per-step"],
          },
        );
        expect(await result.toArray()).toEqual(await alone.toArray());
      });

      test("concurrent 3 in one-per-step gives what one item at a time gives", async () => {
        const alone = Yielded(
          source,
          unevenOperator(),
          upToFive(),
          unevenOperator(),
        );
        const result = Yielded(
          source,
          unevenOperator(),
          upToFive(),
          unevenOperator(),
          {
            concurrent: [3, "one-per-step"],
          },
        );
        expect(await result.toArray()).toEqual(await alone.toArray());
      });

      test("concurrent 2 alone, which is many-per-step, gives what one item at a time gives", async () => {
        const alone = Yielded(
          source,
          unevenOperator(),
          upToFive(),
          unevenOperator(),
        );
        const result = Yielded(
          source,
          unevenOperator(),
          upToFive(),
          unevenOperator(),
          {
            concurrent: 2,
          },
        );
        expect(await result.toArray()).toEqual(await alone.toArray());
      });

      test("concurrent 2 in many-per-step gives what one item at a time gives", async () => {
        const alone = Yielded(
          source,
          unevenOperator(),
          upToFive(),
          unevenOperator(),
        );
        const result = Yielded(
          source,
          unevenOperator(),
          upToFive(),
          unevenOperator(),
          {
            concurrent: [2, "many-per-step"],
          },
        );
        expect(await result.toArray()).toEqual(await alone.toArray());
      });

      test("concurrent 4 in many-per-step gives what one item at a time gives", async () => {
        const alone = Yielded(
          source,
          unevenOperator(),
          upToFive(),
          unevenOperator(),
        );
        const result = Yielded(
          source,
          unevenOperator(),
          upToFive(),
          unevenOperator(),
          {
            concurrent: [4, "many-per-step"],
          },
        );
        expect(await result.toArray()).toEqual(await alone.toArray());
      });
    });

    test("concurrent 3 in many-per-step runs it in a `compose` as outside one", async () => {
      const inCompose = Yielded.compose(Yielded.compose(upToFive()));
      const alone = Yielded(source, unevenOperator(), upToFive());
      const expected = await alone.toArray();
      for (const operator of [upToFive(), inCompose]) {
        const result = Yielded(source, unevenOperator(), operator, {
          concurrent: [3, "many-per-step"],
        });
        expect(await result.toArray()).toEqual(expected);
      }
    });

    test("concurrent 3 in unordered runs it on the items as they arrive, in a `compose` too", async () => {
      const inCompose = Yielded.compose(Yielded.compose(upToFive()));
      for (const operator of [upToFive(), inCompose]) {
        const result = Yielded(source, unevenOperator(), operator, {
          concurrent: [3, "unordered"],
        });
        const items = (await result.toArray()).flat();
        expect(new Set(items).size).toBe(items.length); // each item of the source at most once
        expect(source).toEqual(expect.arrayContaining(items));
      }
    });
  });

  describe("a predicate that takes its time, after an operator with three items at once", () => {
    test("concurrent 3 in many-per-step: batch asks its predicate about one item at a time", async () => {
      const mapperCalls = callCounter();
      const predicateCalls = callCounter();
      await Yielded(
        source,
        Yielded.map((n: number) => mapperCalls.call(n)),
        Yielded.batch(() => predicateCalls.call(true)),
        { concurrent: [3, "many-per-step"] },
      ).consume();
      expect(mapperCalls.running.most).toBe(3); // the operator before it has three items at once, and it has one
      expect(predicateCalls.running.most).toBe(1);
    });

    test("concurrent 3 in many-per-step: takeWhile asks its predicate about one item at a time", async () => {
      const mapperCalls = callCounter();
      const predicateCalls = callCounter();
      await Yielded(
        source,
        Yielded.map((n: number) => mapperCalls.call(n)),
        Yielded.takeWhile(() => predicateCalls.call(true)),
        { concurrent: [3, "many-per-step"] },
      ).consume();
      expect(mapperCalls.running.most).toBe(3); // the operator before it has three items at once, and it has one
      expect(predicateCalls.running.most).toBe(1);
    });
  });

  test("batch gives every item in an unordered one, in groups of the items that arrived together", async () => {
    const result = Yielded(source, unevenOperator(), inPairs(), {
      concurrent: [3, "unordered"],
    });
    const groups = await result.toArray();
    expect(groups.map((group) => group.length)).toEqual([2, 2, 2, 2, 1]);
    expect(groups.flat().toSorted()).toEqual(source);
  });

  test("takeWhile stops at the first item to fail that gets to it in an unordered one", async () => {
    const { source, log } = tracked(range(Infinity));
    const result = Yielded(
      source,
      Yielded.map((n) => later(n, n === 3 ? 1 : 15)), // the third item is the first to arrive
      Yielded.takeWhile((n) => n !== 3),
      { concurrent: [3, "unordered"] },
    );
    expect(await result.toArray()).toEqual([]);
    expect(log.closed).toBe(true);
  });

  test("batch has its groups while one of them waits to be read", async () => {
    const result = Yielded(source, unevenOperator(), inPairs(), {
      concurrent: [3, "one-per-step"],
    });
    expect(await result.toArray()).toEqual(pairs);
  });

  test("batch has them when the operator after it takes its groups", async () => {
    const result = Yielded(
      source,
      inPairs(),
      Yielded.map((group) => later(group, 10)),
      { concurrent: [4, "one-per-step"] },
    );
    expect(await result.toArray()).toEqual(pairs);
  });

  test("takeWhile stops at the first item to fail, and closes the source", async () => {
    const { source, log } = tracked(range(Infinity));
    const result = Yielded(
      source,
      Yielded.map((n) => later(n, 5)),
      Yielded.takeWhile((n) => n < 3),
      { concurrent: [4, "one-per-step"] },
    );
    expect(await result.toArray()).toEqual([1, 2]);
    expect(log.closed).toBe(true);
  });
});

describe("the option", () => {
  const takeOne = Yielded.take<number>(1);

  test("is checked at once", () => {
    const order = "sideways" as IYieldedOrder;
    const create = () => Yielded([], takeOne, { concurrent: [2, order] });
    expect(create).toThrow(RangeError);
    expect(create).toThrow(
      'order must be one of "many-per-step", "one-per-step", "unordered"',
    );
    expect(create).toThrow('but got "sideways"');
    expect(() => Yielded([], takeOne, { concurrent: 0 })).toThrow(
      "the count must be an integer from 1 to 50, but got 0",
    );
    const noCount = [] as unknown as [number, IYieldedOrder];
    expect(() => Yielded([], { concurrent: noCount })).toThrow(RangeError);
  });

  describe("a count of 1", () => {
    /** A mapper that waits as long as its item says, and counts its calls that run at once. */
    const countingMapper = () => {
      const calls = { now: 0, most: 0 };
      const mapper = Yielded.map(async (n: number) => {
        calls.most = Math.max(calls.most, ++calls.now);
        await wait(n);
        calls.now--;
        return n;
      });
      return { calls, mapper };
    };

    test("concurrent 1 in many-per-step is one item at a time", async () => {
      const { calls, mapper } = countingMapper();
      const result = Yielded([30, 10, 20], mapper, {
        concurrent: [1, "many-per-step"],
      });
      expect(await result.toArray()).toEqual([30, 10, 20]);
      expect(calls.most).toBe(1);
    });

    test("concurrent 1 in one-per-step is one item at a time", async () => {
      const { calls, mapper } = countingMapper();
      const result = Yielded([30, 10, 20], mapper, {
        concurrent: [1, "one-per-step"],
      });
      expect(await result.toArray()).toEqual([30, 10, 20]);
      expect(calls.most).toBe(1);
    });

    test("concurrent 1 in unordered is one item at a time too, in the source's order", async () => {
      const { calls, mapper } = countingMapper();
      const result = Yielded([30, 10, 20], mapper, {
        concurrent: [1, "unordered"],
      });
      expect(await result.toArray()).toEqual([30, 10, 20]); // the source's order, in "unordered" too: nothing is there to overtake
      expect(calls.most).toBe(1);
    });
  });

  test('a count alone has the order "many-per-step"', async () => {
    const log: string[] = [];
    const run = (concurrent: 2 | readonly [2, "many-per-step"]) =>
      Yielded(
        [20, 1, 10],
        notingOperator("a", log, (n) => n),
        { concurrent },
      ).toArray();
    expect(await run(2)).toEqual([20, 1, 10]);
    const alone = log.splice(0);
    expect(await run([2, "many-per-step"])).toEqual([20, 1, 10]);
    expect(log).toEqual(alone);
    // Two at once, and 10 only once 20 has gone on.
    expect(alone.slice(0, 3)).toEqual([
      "a 20 starts",
      "a 1 starts",
      "a 1 ends",
    ]);
  });
});
