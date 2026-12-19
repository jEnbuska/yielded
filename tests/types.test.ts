import { describe, expect, expectTypeOf, test } from "vitest";
import {
  Yielded,
  type ICreateOperator,
  type IYielded,
  type IYieldedPipeline,
  type IYieldedOperator,
} from "../src/index.ts";

// The types of Yielded(source, …operators, options?): what each operator's
// callback gets with no annotation, and what the pipeline and its resolvers
// give. The pipelines do run, but the assertions are on their types.

const { signal } = new AbortController();
const promisedWords = Promise.resolve(["a"]);
const load = async (url: string) => ({ ok: true, size: url.length });
async function* asyncNumbers() {
  yield 1;
}

describe("the source", () => {
  test("an iterable gives a pipeline of its items", () => {
    expectTypeOf(Yielded([1, 2])).toEqualTypeOf<IYieldedPipeline<number>>();
    expectTypeOf(Yielded(new Set(["a"]))).toEqualTypeOf<
      IYieldedPipeline<string>
    >();
    expectTypeOf(Yielded([1, 2]).toArray()).toEqualTypeOf<Promise<number[]>>();
  });

  test("an iterator gives one too", () => {
    const generator = (function* () {
      yield 1;
    })();
    expectTypeOf(Yielded(generator)).toEqualTypeOf<IYieldedPipeline<number>>();
  });

  test("an async iterable and a Promise of a source too", () => {
    expectTypeOf(Yielded(asyncNumbers())).toEqualTypeOf<
      IYieldedPipeline<number>
    >();
    expectTypeOf(Yielded(promisedWords)).toEqualTypeOf<
      IYieldedPipeline<string>
    >();
    expectTypeOf(
      Yielded(
        asyncNumbers(),
        Yielded.map((n) => n.toFixed()),
      ).toArray(),
    ).toEqualTypeOf<Promise<string[]>>();
  });
});

describe("operators", () => {
  test("each callback gets what the operator before it gives", () => {
    const result = Yielded(
      [1, 2, 3],
      Yielded.map((n) => n * 2),
      Yielded.filter((n) => n > 2),
      Yielded.take(2),
      Yielded.map((n, index) => `${index}:${n.toFixed(1)}`),
    );
    expectTypeOf(result).toEqualTypeOf<IYieldedPipeline<string>>();
  });

  test("a mapper's Promise<T> gives T", () => {
    const result = Yielded(
      [1, 2],
      Yielded.map((n) => Promise.resolve(n)),
    );
    expectTypeOf(result).toEqualTypeOf<IYieldedPipeline<number>>();
    const either = Yielded(
      [1, 2],
      Yielded.map((n) => (n > 1 ? n : Promise.resolve(String(n)))),
    );
    expectTypeOf(either).toEqualTypeOf<IYieldedPipeline<number | string>>();
    const pairs = Yielded(
      [1, 2],
      Yielded.mapPairwise(async (a, b) => a < b),
    );
    expectTypeOf(pairs).toEqualTypeOf<IYieldedPipeline<boolean>>();
  });

  test("flatMap gives T for a Promise of its items, and for items that are one", () => {
    const promised = Yielded(
      [1, 2],
      Yielded.flatMap(async (n) => [String(n)]),
    );
    expectTypeOf(promised).toEqualTypeOf<IYieldedPipeline<string>>();
    const items = Yielded(
      [1, 2],
      Yielded.flatMap((n) => [Promise.resolve(n)]),
    );
    expectTypeOf(items).toEqualTypeOf<IYieldedPipeline<number>>();
    const flat = Yielded([[Promise.resolve(1)]], Yielded.flat());
    expectTypeOf(flat).toEqualTypeOf<IYieldedPipeline<number>>();
  });

  test("the operator after a Promise<T> gets T, and its callback needs no annotation", () => {
    const result = Yielded(
      [1, 2],
      Yielded.map((n) => Promise.resolve(String(n))),
      Yielded.map((text) => text.length),
    );
    expectTypeOf(result).toEqualTypeOf<IYieldedPipeline<number>>();
  });

  test("a source's Promise<T> gives T", () => {
    const result = Yielded([Promise.resolve(1), 2]);
    expectTypeOf(result).toEqualTypeOf<IYieldedPipeline<number>>();
    const taken = Yielded([Promise.resolve("a")], Yielded.take(1));
    expectTypeOf(taken).toEqualTypeOf<IYieldedPipeline<string>>();
  });

  test("filter and tap take an async callback, and give the item's type", () => {
    const result = Yielded(
      ["a"],
      Yielded.filter(async (text) => text.length > 0),
      Yielded.tap(async (text) => text.trim()),
      Yielded.take(1),
      Yielded.map((text) => text.length),
    );
    expectTypeOf(result).toEqualTypeOf<IYieldedPipeline<number>>();
  });

  test("a type guard narrows the items", () => {
    const result = Yielded(
      [1, "a", null],
      Yielded.filter((item): item is string => typeof item === "string"),
    );
    expectTypeOf(result).toEqualTypeOf<IYieldedPipeline<string>>();
  });

  test("the operators that change the items' type", () => {
    expectTypeOf(Yielded([[1, 2], [3]], Yielded.flat())).toEqualTypeOf<
      IYieldedPipeline<number>
    >();
    expectTypeOf(
      Yielded(
        [1, 2],
        Yielded.flatMap((n) => [String(n)]),
      ),
    ).toEqualTypeOf<IYieldedPipeline<string>>();
    expectTypeOf(
      Yielded(
        [1, 2],
        Yielded.mapPairwise((previous, next) => previous + next > 2),
      ),
    ).toEqualTypeOf<IYieldedPipeline<boolean>>();
    expectTypeOf(
      Yielded(
        [1, 2],
        Yielded.batch((acc) => acc.length < 2),
      ),
    ).toEqualTypeOf<IYieldedPipeline<[number, ...number[]]>>();
  });

  test("the operators that keep the items' type", () => {
    const result = Yielded(
      ["a", "b"],
      Yielded.drop(1),
      Yielded.dropLast(1),
      Yielded.takeWhile((text) => text.length > 0),
      Yielded.tap((text) => text.toUpperCase()),
    );
    expectTypeOf(result).toEqualTypeOf<IYieldedPipeline<string>>();
  });

  test("an operator kept in a variable takes its type from its callback", () => {
    const toText = Yielded.map((n: number) => String(n));
    expectTypeOf(toText).toEqualTypeOf<ICreateOperator<number, string>>();
    expectTypeOf(Yielded([1], toText)).toEqualTypeOf<
      IYieldedPipeline<string>
    >();
  });

  test("an operator's type has what it writes, and the next one reads that awaited", () => {
    const load = Yielded.map(async (n: number) => String(n));
    expectTypeOf(load).toEqualTypeOf<
      ICreateOperator<number, Promise<string>>
    >();
    const result = Yielded(
      [1],
      load,
      Yielded.tap((text) => expectTypeOf(text).toEqualTypeOf<string>()),
    );
    expectTypeOf(result).toEqualTypeOf<IYieldedPipeline<string>>();
    // The last one's too, for the pipeline's items and for a composed one.
    expectTypeOf(Yielded([1], load)).toEqualTypeOf<IYieldedPipeline<string>>();
    const block = Yielded.compose(load, { concurrent: 2 });
    expectTypeOf(block).toEqualTypeOf<
      ICreateOperator<number, Promise<string>>
    >();
    expectTypeOf(Yielded([1], block, { concurrent: 2 })).toEqualTypeOf<
      IYieldedPipeline<string>
    >();
  });

  test("thirty operators, with the options after them", () => {
    const increment = () => Yielded.map((n: number) => n + 1);
    const result = Yielded(
      [1],
      ...([
        increment(),
        increment(),
        increment(),
        increment(),
        increment(),
        increment(),
        increment(),
        increment(),
        increment(),
        increment(),
      ] as const),
      ...([
        increment(),
        increment(),
        increment(),
        increment(),
        increment(),
        increment(),
        increment(),
        increment(),
        increment(),
        increment(),
      ] as const),
      Yielded.map((n) => n + 1),
      Yielded.map((n) => n + 1),
      Yielded.map((n) => n + 1),
      Yielded.map((n) => n + 1),
      Yielded.map((n) => n + 1),
      Yielded.map((n) => n + 1),
      Yielded.map((n) => n + 1),
      Yielded.map((n) => n + 1),
      Yielded.map((n) => n + 1),
      Yielded.map((n) => String(n)),
      { signal },
    );
    expectTypeOf(result).toEqualTypeOf<IYieldedPipeline<string>>();
  });
});

describe("the exported types", () => {
  test("IYielded is the function, and IYieldedPipeline what it returns", () => {
    expectTypeOf(Yielded).toEqualTypeOf<IYielded>();
    const pipe: IYielded = Yielded;
    const pipeline: IYieldedPipeline<number> = pipe([1]);
    expectTypeOf(pipeline.toArray()).toEqualTypeOf<Promise<number[]>>();
    expectTypeOf(pipe.take).toEqualTypeOf(Yielded.take);
  });
});

describe("compose", () => {
  test("its operators get their types from the pipeline around it", () => {
    const result = Yielded(
      ["a", "b"],
      Yielded.map((url) => url.trim()),
      Yielded.compose(
        Yielded.map((url) => load(url)),
        Yielded.filter((response) => response.ok),
        Yielded.map((response) => response.size),
        { concurrent: 3 },
      ),
      Yielded.map((size) => size / 1024),
      { concurrent: 2 },
    );
    expectTypeOf(result).toEqualTypeOf<IYieldedPipeline<number>>();
  });

  test("a block of operators that give no Promise keeps its types", () => {
    const result = Yielded(
      [1],
      Yielded.compose(
        Yielded.map((n) => String(n)),
        { concurrent: 2 },
      ),
      { concurrent: 2 },
    );
    expectTypeOf(result).toEqualTypeOf<IYieldedPipeline<string>>();
  });

  test("needs an operator", async () => {
    // @ts-expect-error nothing to compose
    const empty: ICreateOperator<number> = Yielded.compose();
    // @ts-expect-error nothing to compose
    const idle: ICreateOperator<number> = Yielded.compose({ concurrent: 2 });
    // They still give the items on, as a pipeline with no operators does.
    expect(
      await Yielded([1, 2], empty, idle, { concurrent: 2 }).toArray(),
    ).toEqual([1, 2]);
  });

  test("takes what its first operator takes and gives what its last one gives", () => {
    const block = Yielded.compose(
      Yielded.map(load),
      Yielded.map((response) => response.size),
      { concurrent: 2 },
    );
    expectTypeOf(block).toEqualTypeOf<ICreateOperator<string, number>>();
    expectTypeOf(Yielded(["a"], block, { concurrent: 2 })).toEqualTypeOf<
      IYieldedPipeline<number>
    >();
    // @ts-expect-error the block takes strings
    Yielded([1], block, { concurrent: 2 });
  });

  test("its options are optional, and have no signal", () => {
    const block = Yielded.compose(
      Yielded.map((n: number) => String(n)),
      Yielded.map((text) => text.length > 1),
    );
    expectTypeOf(block).toEqualTypeOf<ICreateOperator<number, boolean>>();
    const toText = Yielded.map((n: number) => String(n));
    // @ts-expect-error the signal is the pipeline's
    Yielded.compose(toText, { signal });
    // @ts-expect-error not an option
    Yielded.compose(toText, { concurent: 2 });
    Yielded.compose(toText, { concurrent: [2, "many-per-step"] });
    Yielded([1], toText, { concurrent: [2, "unordered"], signal });
    const kept = { concurrent: [2, "one-per-step"] } as const;
    Yielded.compose(toText, kept);
    // @ts-expect-error an order goes with a count
    Yielded.compose(toText, { order: "many-per-step" });
    const noCount = () =>
      // @ts-expect-error an order goes with a count
      Yielded.compose(toText, { concurrent: ["many-per-step"] });
    expect(noCount).toThrow("the count must be");
    // @ts-expect-error not an order
    expect(() => Yielded.compose(toText, { concurrent: [2, "up"] })).toThrow(
      "order must be one of",
    );
  });

  // Fails with a compose as a generator (#421's prototype):
  // a compose takes one item at a time through what is in it, so a compose in it can't have a count.
  test.fails("a block in a block, and an operator after a block", () => {
    const nested = Yielded(
      ["a"],
      Yielded.compose(
        Yielded.compose(
          Yielded.map((url) => load(url)),
          {
            concurrent: 2,
          },
        ),
        Yielded.map((response) => response.size),
        { concurrent: 3 },
      ),
      { concurrent: 2 },
    );
    expectTypeOf(nested).toEqualTypeOf<IYieldedPipeline<number>>();
    const resolved = Yielded(
      ["a"],
      Yielded.compose(
        Yielded.map((url) => load(url)),
        { concurrent: 3 },
      ),
      Yielded.map((response) => response.size),
      { concurrent: 2 },
    );
    expectTypeOf(resolved).toEqualTypeOf<IYieldedPipeline<number>>();
  });

  test("a type guard and an async predicate in a block", () => {
    const isText = (item: unknown): item is string => typeof item === "string";
    const result = Yielded(
      ["a", 1],
      Yielded.compose(
        Yielded.filter(isText),
        Yielded.filter(async (text) => text.length > 0),
        { concurrent: 3 },
      ),
      { concurrent: 2 },
    );
    expectTypeOf(result).toEqualTypeOf<IYieldedPipeline<string>>();
  });

  test("operators that don't fit each other are rejected", () => {
    const toText = Yielded.map((n: number) => String(n));
    // @ts-expect-error the operator before gives strings
    Yielded.compose(toText, toText, { concurrent: 2 });
  });
});

describe("options", () => {
  test("come last, after any number of operators", () => {
    expectTypeOf(Yielded([1], { signal })).toEqualTypeOf<
      IYieldedPipeline<number>
    >();
    expectTypeOf(
      Yielded(
        [1],
        Yielded.map((n) => String(n)),
        {},
      ),
    ).toEqualTypeOf<IYieldedPipeline<string>>();
  });

  test("are rejected anywhere else, and so is an unknown option", () => {
    const double = Yielded.map((n: number) => n * 2);
    // @ts-expect-error options before an operator
    expect(() => Yielded([1], { signal }, double)).toThrow(TypeError);
    // @ts-expect-error not an option
    Yielded([1], Yielded.take(1), { sginal: signal });
  });
});

describe("resolvers", () => {
  const numbers = () => Yielded([1, 2]);
  const asyncWords = () => Yielded(asyncNumbers(), Yielded.map(String));

  test("each gives a Promise", () => {
    expectTypeOf(numbers().toSet()).toEqualTypeOf<Promise<Set<number>>>();
    expectTypeOf(asyncWords().toSet()).toEqualTypeOf<Promise<Set<string>>>();
    expectTypeOf(numbers().count()).toEqualTypeOf<Promise<number>>();
    expectTypeOf(asyncWords().count()).toEqualTypeOf<Promise<number>>();
    expectTypeOf(numbers().consume()).toEqualTypeOf<Promise<void>>();
    expectTypeOf(asyncWords().consume()).toEqualTypeOf<Promise<void>>();
  });

  test("first, last, find, minBy and maxBy say when they can give nothing", () => {
    expectTypeOf(numbers().first()).toEqualTypeOf<
      Promise<number | undefined>
    >();
    expectTypeOf(numbers().first("none")).toEqualTypeOf<
      Promise<number | string>
    >();
    expectTypeOf(numbers().last()).toEqualTypeOf<Promise<number | undefined>>();
    expectTypeOf(numbers().find((n) => n > 1)).toEqualTypeOf<
      Promise<number | undefined>
    >();
    expectTypeOf(numbers().minBy((n) => n)).toEqualTypeOf<Promise<number>>();
    expectTypeOf(numbers().maxBy((n) => n, null)).toEqualTypeOf<
      Promise<number | null>
    >();
  });

  test("reduce takes its result's type from the initial value", () => {
    expectTypeOf(numbers().reduce((acc, n) => acc + n)).toEqualTypeOf<
      Promise<number>
    >();
    expectTypeOf(numbers().reduce((acc, n) => acc + n, "")).toEqualTypeOf<
      Promise<string>
    >();
    expectTypeOf(
      asyncWords().reduce((acc, text) => acc + text.length, 0),
    ).toEqualTypeOf<Promise<number>>();
  });

  test("a resolver's callback can't return a Promise", async () => {
    // What a sync callback returns is taken as it is.
    await numbers().find((n) => n > 1);
    await numbers().some((n) => n);
    await numbers().every((n) => n > 0 || undefined);
    await numbers().forEach((n) => void n);
    await numbers().forEach((n) => n);
    // @ts-expect-error an async predicate
    await numbers().find(async (n) => n > 1);
    // @ts-expect-error an async predicate
    await numbers().some(async (n) => n > 1);
    // @ts-expect-error a predicate that returns a Promise
    await numbers().every((n) => Promise.resolve(n > 1));
    // @ts-expect-error an async callback
    await numbers().forEach(async (n) => void n);
    // @ts-expect-error an async reducer
    await numbers().reduce(async (acc, n) => (await acc) + n, 0);
    const zero = Promise.resolve(0);
    // @ts-expect-error an async reducer, with a Promise to start from
    await numbers().reduce(async (acc, n) => (await acc) + n, zero);
    // @ts-expect-error an async selector
    await numbers().sumBy(async (n) => n);
    // @ts-expect-error an async selector
    await numbers().minBy(async (n) => n);
    // @ts-expect-error an async key selector
    await numbers().groupBy(async (n) => n);
  });

  test("takeWhile and batch take a predicate that returns a boolean", () => {
    Yielded(
      [1, 2],
      Yielded.takeWhile((n) => n < 2),
    );
    Yielded(
      [1, 2],
      Yielded.batch((group, next) => group.length < 2 && next > 0),
    );
    // @ts-expect-error an async predicate
    Yielded.takeWhile(async (n: number) => n < 2);
    // @ts-expect-error a predicate that doesn't return a boolean
    Yielded.takeWhile((n: number) => n);
    // @ts-expect-error an async predicate
    Yielded.batch(async (group: number[]) => group.length < 2);
    // @ts-expect-error a predicate that doesn't return a boolean
    Yielded.batch((group: number[]) => group.length);
  });

  test("a group of batch is never empty", () => {
    const groups = Yielded(
      [1, 2, 3],
      // Its first item is a number, not `number | undefined`.
      Yielded.batch((group, next) => group[0] + 1 === next),
    );
    expectTypeOf(groups).toEqualTypeOf<
      IYieldedPipeline<[number, ...number[]]>
    >();
  });

  test("groupBy names the groups it was given", async () => {
    const parity = (n: number) => (n % 2 === 0 ? "even" : "odd");
    expectTypeOf(numbers().groupBy(parity)).toEqualTypeOf<
      Promise<Partial<Record<"even" | "odd", number[]>>>
    >();
    expectTypeOf(
      (await numbers().groupBy(parity, ["even"])).even,
    ).toEqualTypeOf<number[]>();
  });
});

describe("what doesn't type-check", () => {
  test("an operator that doesn't take what the one before it gives", () => {
    Yielded(
      [1],
      Yielded.map((n) => String(n)),
      // @ts-expect-error the step before gives strings
      Yielded.map((n: number) => n + 1),
    );
  });

  test("an operator that returns an item instead of yielding it", () => {
    async function* returning(): IYieldedOperator<number> {
      const data = yield { type: "READ" };
      // @ts-expect-error returning only finishes it
      return { type: "WRITE", data };
    }
    void returning;
  });

  test("a resolver's result used without awaiting it", () => {
    // @ts-expect-error toArray gives a Promise, even over a sync source
    void Yielded([1]).toArray().length;
  });

  test("a pipeline read with for…of", () => {
    // @ts-expect-error a pipeline is an async iterator only
    expect(() => [...Yielded([1])]).toThrow(TypeError);
  });
});
