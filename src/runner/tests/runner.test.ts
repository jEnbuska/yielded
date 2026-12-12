import { describe, expect, test } from "vitest";
import { Yielded } from "../../index.ts";
import {
  Y,
  awaited,
  batch,
  drop,
  dropLast,
  filter,
  flat,
  flatMap,
  map,
  mapPairwise,
  take,
  takeWhile,
  tap,
} from "../index.ts";

// The runner prototype (#421): each operator against today's Yielded, and
// what the runner itself decides: what it awaits, reads and closes.

const later = <T>(value: T) =>
  new Promise<T>((resolve) => setTimeout(resolve, 1, value));

/** The prototype has no async resolvers yet, so the tests collect by hand. */
async function collect(pipeline: AsyncIterable<unknown>) {
  const items: unknown[] = [];
  // `for await` over an async iterator gives each value as it is.
  for await (const item of pipeline) items.push(item);
  return items;
}

/** An endless source that counts its reads and tells when it's closed. */
function counted<T>(toItem: (count: number) => T) {
  const log = { reads: 0, closed: false };
  const source = (function* () {
    try {
      while (true) yield toItem(++log.reads);
    } finally {
      log.closed = true;
    }
  })();
  return { source, log };
}

const numbers = [1, 2, 3, 4, 5, 6];
const nested = [[1, 2], [3, [4, [5]]], 6];
const add = (a: number, b: number) => a + b;

type Case = {
  source: unknown[];
  today: (pipeline: any) => any;
  operator: () => Generator<any, void, any>;
};

const cases: Record<string, Case> = {
  map: {
    source: numbers,
    today: (y) => y.map((n: number) => n * 2),
    operator: () => map((n: number) => n * 2),
  },
  filter: {
    source: numbers,
    today: (y) => y.filter((n: number) => n % 2),
    operator: () => filter((n: number) => n % 2),
  },
  tap: {
    source: numbers,
    today: (y) => y.tap((n: number) => n),
    operator: () => tap((n: number) => n),
  },
  "take(2)": {
    source: numbers,
    today: (y) => y.take(2),
    operator: () => take(2),
  },
  "take(0)": {
    source: numbers,
    today: (y) => y.take(0),
    operator: () => take(0),
  },
  takeWhile: {
    source: numbers,
    today: (y) => y.takeWhile((n: number) => n < 4),
    operator: () => takeWhile((n: number) => n < 4),
  },
  "drop(2)": {
    source: numbers,
    today: (y) => y.drop(2),
    operator: () => drop(2),
  },
  "drop, past the end": {
    source: numbers,
    today: (y) => y.drop(9),
    operator: () => drop(9),
  },
  "dropLast(2)": {
    source: numbers,
    today: (y) => y.dropLast(2),
    operator: () => dropLast(2),
  },
  "flat()": {
    source: nested,
    today: (y) => y.flat(),
    operator: () => flat(),
  },
  "flat(2)": {
    source: nested,
    today: (y) => y.flat(2),
    operator: () => flat(2),
  },
  flatMap: {
    source: numbers,
    today: (y) => y.flatMap((n: number) => [n, n]),
    operator: () => flatMap((n: number) => [n, n]),
  },
  mapPairwise: {
    source: numbers,
    today: (y) => y.mapPairwise(add),
    operator: () => mapPairwise(add),
  },
  "mapPairwise, one item": {
    source: [1],
    today: (y) => y.mapPairwise(add),
    operator: () => mapPairwise(add),
  },
  batch: {
    source: numbers,
    today: (y) => y.batch((acc: number[]) => acc.length < 4),
    operator: () => batch((acc: number[]) => acc.length < 4),
  },
  "an empty source": {
    source: [],
    today: (y) => y.map((n: number) => n),
    operator: () => map((n: number) => n),
  },
};

describe("the runner's operators give what today's Yielded gives", () => {
  describe.each(Object.entries(cases))(
    "%s",
    (_name, { source, today, operator }) => {
      test("sync", () => {
        const expected = today(Yielded.from(source)).toArray();
        expect(Y(source, operator()).toArray()).toEqual(expected);
      });

      test("after await, over a source of Promises", async () => {
        const promises = () => source.map((item) => later(item));
        const expected = await today(
          Yielded.from(promises()).awaited(),
        ).toArray();
        const result = await collect(Y(promises(), awaited(), operator()));
        expect(result).toEqual(expected);
      });
    },
  );
});

describe("only await awaits", () => {
  const double = (n: number) => later(n * 2);

  test("sync: a mapper's Promise is the item", () => {
    const result = Y([1, 2], map(double)).toArray();
    expect(result).toEqual([expect.any(Promise), expect.any(Promise)]);
  });

  test("await after a map gives the values its Promises resolve to", async () => {
    const result = await collect(Y(numbers, map(double), awaited()));
    expect(result).toEqual([2, 4, 6, 8, 10, 12]);
  });

  test("a map after await isn't awaited: its Promise is the item", async () => {
    const result = await collect(Y([1, 2], awaited(), map(double)));
    expect(result).toEqual([expect.any(Promise), expect.any(Promise)]);
    expect(await Promise.all(result)).toEqual([2, 4]);
  });

  test("an async filter is written out as map, await, filter, map", async () => {
    const result = await collect(
      Y(
        numbers,
        map(async (n: number) => [n, await later(n % 2 === 0)] as const),
        awaited(),
        filter(([, keep]: readonly [number, boolean]) => keep),
        map(([n]: readonly [number, boolean]) => n),
      ),
    );
    expect(result).toEqual([2, 4, 6]);
  });
});

describe("the runner reads only what the last operator needs", () => {
  test("take(0) reads nothing", () => {
    const { source, log } = counted((count) => count);
    expect(Y(source, take(0)).toArray()).toEqual([]);
    expect(log.reads).toBe(0);
  });

  test("take(2) reads two items and closes the source", () => {
    const { source, log } = counted((count) => count);
    expect(Y(source, take(2)).toArray()).toEqual([1, 2]);
    expect(log).toEqual({ reads: 2, closed: true });
  });

  test("after await, take(2) reads two items and closes the source", async () => {
    const { source, log } = counted((count) => later(count));
    expect(await collect(Y(source, awaited(), take(2)))).toEqual([1, 2]);
    expect(log).toEqual({ reads: 2, closed: true });
  });

  test("flatMap gives its items one at a time, and take closes what it was reading", () => {
    const { source, log } = counted((count) => count);
    const inner = { closed: false };
    const thrice = function* (n: number) {
      try {
        yield n;
        yield n;
        yield n;
      } finally {
        inner.closed = true;
      }
    };
    expect(Y(source, flatMap(thrice), take(4)).toArray()).toEqual([1, 1, 1, 2]);
    expect(log).toEqual({ reads: 2, closed: true });
    expect(inner.closed).toBe(true);
  });
});

describe("an operator is used once", () => {
  test("a second pipeline over the same operator gives nothing", () => {
    const double = map((n: number) => n * 2);
    expect(Y([1, 2], double).toArray()).toEqual([2, 4]);
    expect(Y([1, 2], double).toArray()).toEqual([]);
  });
});
