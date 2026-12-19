import { describe, expect, test } from "vitest";
import {
  Yielded,
  type ICreateOperator,
  type IYieldedOrder,
} from "../../src/index.ts";
import { later } from "../utils.ts";

// Random pipelines, with composed operators anywhere in them and inside each
// other, each compared with the same operators run one item at a time. The
// pipelines are the same in every run of the tests. A failure names its own,
// to write a test of it.

type IPipe = (source: unknown, ...rest: unknown[]) => AsyncIterable<unknown>;
const pipe = Yielded as unknown as IPipe;
const compose = Yielded.compose as (...rest: unknown[]) => ICreateOperator<any>;
type IKinds = Record<string, (n: number) => ICreateOperator<any>>;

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
const independent: IKinds = {
  map: () => Yielded.map((item) => [item]),
  flat: () => Yielded.flat(),
  filter: (n) => Yielded.filter((item) => sum(item) % 4 !== n),
  flatMap: (n) => Yielded.flatMap((item) => Array(n).fill(item)),
  tap: () => Yielded.tap(() => undefined),
  slowMap: () => Yielded.map((item) => slowly(item, item)),
  slowFilter: (n) =>
    Yielded.filter((item) => slowly(item, sum(item) % 5 !== n)),
  slowTap: () => Yielded.tap((item) => slowly(item, item)),
};
/** Those that fail for some items. */
const failing: IKinds = {
  failingMap: () => Yielded.map(failAt),
  slowFailingMap: () =>
    Yielded.map(async (item) => failAt(await slowly(item, item))),
};
/** Those that remember something, so they need the items in order. */
const remembering: IKinds = {
  index: () => Yielded.map((item, index) => [item, index]),
  take: (n) => Yielded.take(n + 1),
  drop: (n) => Yielded.drop(n),
  dropLast: (n) => Yielded.dropLast(n),
  mapPairwise: () => Yielded.mapPairwise((before, next) => [before, next]),
  slowPairwise: () =>
    Yielded.mapPairwise((before, next) => slowly(next, [before, next])),
};
/** Those that run only with one item per step. */
const onePerStep: IKinds = {
  takeWhile: (n) => Yielded.takeWhile((item) => sum(item) < 12 + n),
  batch: (n) => Yielded.batch((group) => group.length < n + 1),
};
const kinds = { ...independent, ...failing, ...remembering, ...onePerStep };

/** The same numbers from 0 up to `limit` every time (mulberry32). */
function createPick(seed: number) {
  let state = seed;
  return (limit: number) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296) * limit);
  };
}

type ILeaf = { kind: string; n: number };
type IBlock = { compose: INode[]; concurrent: number; order?: IYieldedOrder };
type INode = ILeaf | IBlock;
type IPipeline = { nodes: INode[]; size: number; options: IBlock };

const isBlock = (node: INode): node is IBlock => "compose" in node;
const optionOf = ({ concurrent, order }: IBlock) =>
  order ? [concurrent, order] : concurrent;
/** The operators of a pipeline, new ones each time. */
const build = (nodes: INode[]): ICreateOperator<any>[] =>
  nodes.map((node) =>
    isBlock(node)
      ? compose(...build(node.compose), { concurrent: optionOf(node) })
      : kinds[node.kind]!(node.n),
  );
/** The same operators with nothing composed. */
const flatten = (nodes: INode[]): ILeaf[] =>
  nodes.flatMap((node) => (isBlock(node) ? flatten(node.compose) : [node]));
const show = (nodes: INode[]): string =>
  nodes
    .map((node) =>
      isBlock(node)
        ? `compose(${show(node.compose)}, ${JSON.stringify(optionOf(node))})`
        : `${node.kind}(${node.n})`,
    )
    .join(", ");

/**
 * Random pipelines. `orders` are those a count above 1 can have, and
 * `kindsIn` gives the operators that run in an order.
 */
function createPipelines(
  count: number,
  seed: number,
  orders: IYieldedOrder[],
  kindsIn: (order: IYieldedOrder) => IKinds,
): IPipeline[] {
  const pick = createPick(seed);
  const counted = (limit: number): Pick<IBlock, "concurrent" | "order"> => {
    const concurrent = 1 + pick(limit);
    // A count of 1 takes no order but "one-per-step".
    const order = concurrent === 1 ? undefined : orders[pick(orders.length)];
    return { concurrent, order };
  };
  /** How many runners run what is in something with these options. */
  const runnersOf = ({
    concurrent,
    order,
  }: Pick<IBlock, "concurrent" | "order">) =>
    order === "unordered" ? 1 : concurrent;
  const nodes = (
    enclosing: IYieldedOrder,
    runners: number,
    depth: number,
  ): INode[] =>
    Array.from({ length: 1 + pick(depth === 0 ? 5 : 3) }, (): INode => {
      if (depth < 2 && pick(10) < 3) {
        // One with a count above 1 throws where one runner runs it.
        const options = counted(runners === 1 ? 1 : 4);
        // #421's prototype: each generator of a composed operator takes one
        // item at a time through what is in it. With a count above 1 the
        // operators in it get their items in any order, whatever its own.
        const inner =
          enclosing === "unordered" || options.concurrent > 1
            ? "unordered"
            : "one-per-step";
        return { compose: nodes(inner, 1, depth + 1), ...options };
      }
      const names = Object.keys(kindsIn(enclosing));
      return { kind: names[pick(names.length)]!, n: pick(4) };
    });
  return Array.from({ length: count }, () => {
    const options = counted(5);
    return {
      options: { compose: [], ...options },
      nodes: nodes(options.order ?? "one-per-step", runnersOf(options), 0),
      size: pick(12),
    };
  });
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

/**
 * A pipeline that stops would otherwise end the whole run with a timeout that
 * names nothing. Its signal aborts it instead, so its result is the
 * `TimeoutError`, under its own name.
 */
const stopsAfter = (ms = 10_000) => AbortSignal.timeout(ms);

/** What a pipeline gives one item at a time, and as it is written. */
async function run({ nodes, size, options }: IPipeline) {
  const source = Array.from({ length: size }, (_, n) => n + 1);
  const alone = flatten(nodes).map(({ kind, n }) => kinds[kind]!(n));
  const expected = await collect(pipe(source, ...alone));
  const got = await collect(
    pipe(source, ...build(nodes), {
      concurrent: optionOf(options),
      signal: stopsAfter(),
    }),
  );
  const name = `${show(nodes)}, ${JSON.stringify(optionOf(options))}, over ${size} items`;
  return { name, expected, got };
}

/** A few hundred at a time, so that their timers stay close to their times. */
async function runAll(pipelines: IPipeline[]) {
  const results: Awaited<ReturnType<typeof run>>[] = [];
  for (let from = 0; from < pipelines.length; from += 300) {
    results.push(
      ...(await Promise.all(pipelines.slice(from, from + 300).map(run))),
    );
  }
  return results;
}

/** The calls that run at once among the operators of one pipeline or composed operator. */
type IScope = { name: string; limit: number; running: number; most: number };

/**
 * The same pipeline with its slow callbacks counted: those of the pipeline's
 * own operators together, and those of each composed operator's own.
 */
function countCalls({ nodes, options }: IPipeline) {
  const scopes: IScope[] = [];
  // #421's prototype: a composed operator in another one runs once in each
  // generator of that one, so `copies` times its own count.
  const scopeOf = (name: string, { concurrent }: IBlock, copies = 1) => {
    const scope = { name, limit: concurrent * copies, running: 0, most: 0 };
    scopes.push(scope);
    return scope;
  };
  const counted =
    <TArgs extends unknown[], T>(scope: IScope, call: (...args: TArgs) => T) =>
    async (...args: TArgs) => {
      scope.most = Math.max(scope.most, ++scope.running);
      try {
        return await call(...args);
      } finally {
        scope.running--;
      }
    };
  const slow = (scope: IScope): IKinds => ({
    slowMap: () => Yielded.map(counted(scope, (item) => slowly(item, item))),
    slowFilter: (n) =>
      Yielded.filter(
        counted(scope, (item) => slowly(item, sum(item) % 5 !== n)),
      ),
    slowTap: () => Yielded.tap(counted(scope, (item) => slowly(item, item))),
    slowPairwise: () =>
      Yielded.mapPairwise(
        counted(scope, (before, next) => slowly(next, [before, next])),
      ),
  });
  const buildIn = (
    scope: IScope,
    inside: INode[],
    isNested = false,
  ): ICreateOperator<any>[] =>
    inside.map((node) =>
      isBlock(node)
        ? compose(
            ...buildIn(
              scopeOf(
                `compose(${show(node.compose)})`,
                node,
                isNested ? scope.limit : 1,
              ),
              node.compose,
              true,
            ),
            { concurrent: optionOf(node) },
          )
        : (slow(scope)[node.kind] ?? kinds[node.kind]!)(node.n),
    );
  const operators = buildIn(scopeOf("the pipeline", options), nodes);
  return { operators, scopes };
}

describe("random pipelines", () => {
  test("give what one item at a time gives, in the orders where nothing overtakes, for 3000 of them", async () => {
    const pipelines = createPipelines(
      3000,
      2026,
      ["many-per-step", "one-per-step"],
      // #421's prototype: "unordered" is what the operators in a composed
      // operator with a count above 1 have, whatever its own order, so
      // those that remember something don't give the same there.
      (order) =>
        order === "one-per-step"
          ? kinds
          : order === "unordered"
            ? { ...independent, ...failing }
            : { ...independent, ...failing, ...remembering },
    );
    for (const { name, expected, got } of await runAll(pipelines)) {
      expect({ name, got }).toEqual({ name, got: expected });
    }
  }, 60_000);

  test("never make more calls at once than their concurrent, nor a composed operator more than its own, for 2000 of them", async () => {
    const pipelines = createPipelines(
      2000,
      2028,
      ["many-per-step", "one-per-step"],
      (order) =>
        order === "one-per-step"
          ? { ...independent, ...remembering, ...onePerStep }
          : order === "unordered"
            ? independent
            : { ...independent, ...remembering },
    );
    const over: string[] = [];
    for (let from = 0; from < pipelines.length; from += 300) {
      await Promise.all(
        pipelines.slice(from, from + 300).map(async (pipeline) => {
          const { operators, scopes } = countCalls(pipeline);
          const source = Array.from(
            { length: 4 + pipeline.size },
            (_, n) => n + 1,
          );
          const got = await collect(
            pipe(source, ...operators, {
              concurrent: optionOf(pipeline.options),
              signal: stopsAfter(),
            }),
          );
          if (`${got.at(-1)}`.startsWith("TimeoutError")) {
            over.push(
              `it stopped: ${show(pipeline.nodes)}, ${JSON.stringify(optionOf(pipeline.options))}`,
            );
          }
          for (const { name, limit, most } of scopes) {
            if (most <= limit) continue;
            over.push(
              `${most} calls at once, with concurrent ${limit}, in ${name} of ${show(pipeline.nodes)}, ${JSON.stringify(optionOf(pipeline.options))}`,
            );
          }
        }),
      );
    }
    expect(over).toEqual([]);
  }, 60_000);

  test("give the same items in any mix of orders, and fail when one item at a time fails, for 1500 of them", async () => {
    const pipelines = createPipelines(
      1500,
      2027,
      ["many-per-step", "one-per-step", "unordered"],
      () => ({ ...independent, ...failing }),
    );
    const results = await runAll(pipelines);
    const sorted = (items: unknown[]) =>
      items.map((item) => JSON.stringify(item)).sort();
    const fails = (items: unknown[]) =>
      `${items.at(-1)}`.startsWith("Error: failed at");
    for (const { name, expected, got } of results) {
      expect({ name, fails: fails(got) }).toEqual({
        name,
        fails: fails(expected),
      });
      // Which item fails first depends on the order, and so does what came
      // out before it.
      if (fails(expected)) continue;
      expect({ name, got: sorted(got) }).toEqual({
        name,
        got: sorted(expected),
      });
    }
  }, 60_000);
});

describe("`map`, `flatMap` and `batch` before, in and after a composed operator", () => {
  // A group that `batch` gives at the end of the source is an item no call
  // brought, and so is each item `flatMap` gives after the first. With one runner it once stopped 1510 of these pipelines, each
  // with a `batch` in the composed operator and two operators after it.
  const around: IKinds = {
    map: () => Yielded.map((item) => later(item)),
    "batch of 1": () => Yielded.batch(() => false),
    "batch of 2": () => Yielded.batch((group) => group.length < 2),
    "flatMap to 2": () => Yielded.flatMap((item) => [item, item]),
    "batch of all": () => Yielded.batch(() => true),
  };
  /** Every list of `min` to `max` of them. */
  const lists = (min: number, max: number) => {
    const all: string[][] = min === 0 ? [[]] : [];
    let longest: string[][] = [[]];
    for (let length = 1; length <= max; length++) {
      longest = longest.flatMap((list) =>
        Object.keys(around).map((name) => [...list, name]),
      );
      if (length >= min) all.push(...longest);
    }
    return all;
  };
  const made = (list: string[]) => list.map((name) => around[name]!(0));
  const cases = [3, 5].flatMap((size) =>
    lists(0, 1).flatMap((before) =>
      lists(1, 3).flatMap((inside) =>
        lists(0, 2).map((after) => ({ size, before, inside, after })),
      ),
    ),
  );

  test.each([1, 2])(
    "give what they give written out, with %i at a time, for every list of them",
    async (concurrent) => {
      const wrong: string[] = [];
      const check = async ({
        size,
        before,
        inside,
        after,
      }: (typeof cases)[0]) => {
        const source = Array.from({ length: size }, (_, n) => n + 1);
        const expected = await collect(
          pipe(source, ...made([...before, ...inside, ...after])),
        );
        const got = await collect(
          pipe(
            source,
            ...made(before),
            compose(...made(inside)),
            ...made(after),
            {
              concurrent: [concurrent, "one-per-step"],
              signal: stopsAfter(),
            },
          ),
        );
        if (JSON.stringify(got) === JSON.stringify(expected)) return;
        wrong.push(
          `${before} | compose(${inside}) | ${after}, over ${size} items: ${JSON.stringify(got)}`,
        );
      };
      for (let from = 0; from < cases.length; from += 1500) {
        await Promise.all(cases.slice(from, from + 1500).map(check));
      }
      expect(wrong).toEqual([]);
    },
    180_000,
  );
});
