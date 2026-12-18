import { describe, expect, test } from "vitest";
import {
  Yielded,
  type ICreateOperator,
  type IYieldedOrder,
} from "../../src/index.ts";
import { later } from "../utils.ts";

// Random pipelines, each run one item at a time and then in an order where
// nothing overtakes, which has to give exactly the same: the items,
// their order, and where an error comes. The pipelines are the same in every
// run of the tests. A failure names its own, to write a test of it.

type IPipe = (source: unknown, ...rest: unknown[]) => AsyncIterable<unknown>;
const pipe = Yielded as unknown as IPipe;
const compose = Yielded.compose as (...rest: unknown[]) => ICreateOperator<any>;

const sum = (item: unknown): number =>
  Array.isArray(item)
    ? item.reduce((total: number, one) => total + sum(one), 0)
    : Number(item);
/** Takes a while that depends on the item, so that later ones are quicker. */
const slowly = <T>(item: unknown, value: T) =>
  later(value, (sum(item) * 5) % 7);
const failAt = (item: unknown) => {
  if (sum(item) % 13 === 9) throw new Error(`failed at ${sum(item)}`);
  return item;
};

/** Those that give the same for an item, whatever came before it. */
const independent: Record<string, (n: number) => ICreateOperator<any>> = {
  map: () => Yielded.map((item) => [item]),
  filter: (n) => Yielded.filter((item) => sum(item) % 4 !== n),
  flatMap: (n) => Yielded.flatMap((item) => Array(n).fill(item)),
  failingMap: () => Yielded.map(failAt),
  slowMap: () => Yielded.resolve(Yielded.map((item) => slowly(item, item))),
  slowFilter: (n) =>
    Yielded.resolve(
      Yielded.filter((item) => slowly(item, sum(item) % 5 !== n)),
    ),
  slowFailingMap: () =>
    Yielded.resolve(
      Yielded.map(async (item) => failAt(await slowly(item, item))),
    ),
};
/** Those that remember something, so they need the items in order. */
const remembering: Record<string, (n: number) => ICreateOperator<any>> = {
  index: () => Yielded.map((item, index) => [item, index]),
  take: (n) => Yielded.take(n + 1),
  drop: (n) => Yielded.drop(n),
  dropLast: (n) => Yielded.dropLast(n),
  mapPairwise: () => Yielded.mapPairwise((before, next) => [before, next]),
};
/** Those that run only with one item per step. */
const onePerStep: Record<string, (n: number) => ICreateOperator<any>> = {
  takeWhile: (n) => Yielded.takeWhile((item) => sum(item) < 12 + n),
  slowTakeWhile: (n) =>
    Yielded.resolve(
      Yielded.takeWhile((item) => slowly(item, sum(item) < 10 + n)),
    ),
  batch: (n) => Yielded.batch((group) => group.length < n + 1),
};

/** The same numbers from 0 up to `limit` every time. */
function createPick(seed: number) {
  let state = seed;
  return (limit: number) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return Math.floor((state / 2147483648) * limit);
  };
}

async function collect(items: AsyncIterable<unknown>) {
  const collected: unknown[] = [];
  try {
    for await (const item of items) collected.push(item);
  } catch (error) {
    collected.push(`${error}`);
  }
  return collected;
}

describe.each([
  ["many-per-step", { ...independent, ...remembering }],
  ["one-per-step", { ...independent, ...remembering, ...onePerStep }],
] as [IYieldedOrder, typeof independent][])("order: %j", (order, kinds) => {
  const names = Object.keys(kinds);
  const pick = createPick(2026);
  const pipelines = Array.from({ length: 200 }, () => {
    const chosen = Array.from(
      { length: 1 + pick(6) },
      () => [names[pick(names.length)]!, pick(4)] as const,
    );
    return {
      chosen,
      size: pick(10),
      // From 2: a count of 1 takes no order but "one-per-step".
      concurrent: 2 + pick(4),
      // The first few are in a block of their own.
      inBlock: pick(chosen.length + 1),
    };
  });

  test("gives what one item at a time gives, for 200 random pipelines", async () => {
    await Promise.all(
      pipelines.map(async (pipeline) => {
        const { chosen, size, concurrent, inBlock } = pipeline;
        const source = Array.from({ length: size }, (_, n) => n + 1);
        const create = () => chosen.map(([name, n]) => kinds[name]!(n));
        const expected = await collect(pipe(source, ...create()));

        const options = { concurrent: [concurrent, order] } as const;
        const flat = await collect(pipe(source, ...create(), options));
        const operators = create();
        const block = compose(...operators.slice(0, inBlock), {
          concurrent: [3, order],
        });
        const rest = operators.slice(inBlock);
        const nested = await collect(pipe(source, block, ...rest, options));

        expect({ pipeline, flat, nested }).toEqual({
          pipeline,
          flat: expected,
          nested: expected,
        });
      }),
    );
  });
});
