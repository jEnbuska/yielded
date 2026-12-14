import { describe, expect, expectTypeOf, test } from "vitest";
import {
  Yielded,
  type IAsyncYielded,
  type IYielded,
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
  test("an iterable gives a sync pipeline of its items", () => {
    expectTypeOf(Yielded([1, 2])).toEqualTypeOf<IYielded<number>>();
    expectTypeOf(Yielded(new Set(["a"]))).toEqualTypeOf<IYielded<string>>();
    expectTypeOf(Yielded([1, 2]).toArray()).toEqualTypeOf<number[]>();
  });

  test("an iterator gives a sync pipeline", () => {
    const generator = (function* () {
      yield 1;
    })();
    expectTypeOf(Yielded(generator)).toEqualTypeOf<IYielded<number>>();
  });

  test("an async iterable and a Promise give an async pipeline", () => {
    expectTypeOf(Yielded(asyncNumbers())).toEqualTypeOf<
      IAsyncYielded<number>
    >();
    expectTypeOf(Yielded(promisedWords)).toEqualTypeOf<IAsyncYielded<string>>();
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
    expectTypeOf(result).toEqualTypeOf<IYielded<string>>();
  });

  test("a sync pipeline keeps a Promise as it is", () => {
    const result = Yielded(
      [1, 2],
      Yielded.map((n) => Promise.resolve(n)),
    );
    expectTypeOf(result).toEqualTypeOf<IYielded<Promise<number>>>();
  });

  test("await gives T for Promise<T>, and the pipeline is async from there", () => {
    const result = Yielded(
      [1, 2],
      Yielded.map((n) => Promise.resolve(String(n))),
      Yielded.await(),
      Yielded.map((text) => text.length),
    );
    expectTypeOf(result).toEqualTypeOf<IAsyncYielded<number>>();
  });

  test("a map after await isn't awaited", () => {
    const result = Yielded(
      [1],
      Yielded.await(),
      Yielded.map((n) => Promise.resolve(n)),
    );
    expectTypeOf(result).toEqualTypeOf<IAsyncYielded<Promise<number>>>();
  });

  test("a type guard narrows the items", () => {
    const result = Yielded(
      [1, "a", null],
      Yielded.filter((item): item is string => typeof item === "string"),
    );
    expectTypeOf(result).toEqualTypeOf<IYielded<string>>();
  });

  test("the operators that change the items' type", () => {
    expectTypeOf(Yielded([[1, 2], [3]], Yielded.flat())).toEqualTypeOf<
      IYielded<number>
    >();
    expectTypeOf(
      Yielded(
        [1, 2],
        Yielded.flatMap((n) => [String(n)]),
      ),
    ).toEqualTypeOf<IYielded<string>>();
    expectTypeOf(
      Yielded(
        [1, 2],
        Yielded.mapPairwise((previous, next) => previous + next > 2),
      ),
    ).toEqualTypeOf<IYielded<boolean>>();
    expectTypeOf(
      Yielded(
        [1, 2],
        Yielded.batch((acc) => acc.length < 2),
      ),
    ).toEqualTypeOf<IYielded<number[]>>();
  });

  test("the operators that keep the items' type", () => {
    const result = Yielded(
      ["a", "b"],
      Yielded.drop(1),
      Yielded.dropLast(1),
      Yielded.takeWhile((text) => text.length > 0),
      Yielded.tap((text) => text.toUpperCase()),
    );
    expectTypeOf(result).toEqualTypeOf<IYielded<string>>();
  });

  test("an operator kept in a variable takes its type from its callback", () => {
    const toText = Yielded.map((n: number) => String(n));
    expectTypeOf(toText).toEqualTypeOf<IYieldedOperator<number, string>>();
    expectTypeOf(Yielded([1], toText)).toEqualTypeOf<IYielded<string>>();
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
    expectTypeOf(result).toEqualTypeOf<IYielded<string>>();
  });
});

describe("parallel", () => {
  test("its operators get their types from the pipeline around it", () => {
    const result = Yielded(
      ["a", "b"],
      Yielded.map((url) => url.trim()),
      Yielded.parallel(
        3,
        Yielded.map((url) => load(url)),
        Yielded.await(),
        Yielded.filter((response) => response.ok),
        Yielded.map((response) => response.size),
      ),
      Yielded.map((size) => size / 1024),
    );
    expectTypeOf(result).toEqualTypeOf<IAsyncYielded<number>>();
  });

  test("a block makes the pipeline async, with or without an await", () => {
    const result = Yielded(
      [1],
      Yielded.parallel(
        2,
        Yielded.map((n) => String(n)),
      ),
    );
    expectTypeOf(result).toEqualTypeOf<IAsyncYielded<string>>();
    expectTypeOf(Yielded([1], Yielded.parallel(2))).toEqualTypeOf<
      IAsyncYielded<number>
    >();
  });
});

describe("options", () => {
  test("come last, after any number of operators", () => {
    expectTypeOf(Yielded([1], { signal })).toEqualTypeOf<IYielded<number>>();
    expectTypeOf(
      Yielded(
        [1],
        Yielded.map((n) => String(n)),
        {},
      ),
    ).toEqualTypeOf<IYielded<string>>();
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

  test("a sync pipeline's give the value, an async one's a Promise of it", () => {
    expectTypeOf(numbers().toSet()).toEqualTypeOf<Set<number>>();
    expectTypeOf(asyncWords().toSet()).toEqualTypeOf<Promise<Set<string>>>();
    expectTypeOf(numbers().count()).toEqualTypeOf<number>();
    expectTypeOf(asyncWords().count()).toEqualTypeOf<Promise<number>>();
    expectTypeOf(numbers().consume()).toEqualTypeOf<void>();
    expectTypeOf(asyncWords().consume()).toEqualTypeOf<Promise<void>>();
  });

  test("first, last, find, minBy and maxBy say when they can give nothing", () => {
    expectTypeOf(numbers().first()).toEqualTypeOf<number | undefined>();
    expectTypeOf(numbers().first("none")).toEqualTypeOf<number | string>();
    expectTypeOf(numbers().last()).toEqualTypeOf<number | undefined>();
    expectTypeOf(numbers().find((n) => n > 1)).toEqualTypeOf<
      number | undefined
    >();
    expectTypeOf(numbers().minBy((n) => n)).toEqualTypeOf<number>();
    expectTypeOf(numbers().maxBy((n) => n, null)).toEqualTypeOf<
      number | null
    >();
  });

  test("reduce takes its result's type from the initial value", () => {
    expectTypeOf(numbers().reduce((acc, n) => acc + n)).toEqualTypeOf<number>();
    expectTypeOf(
      numbers().reduce((acc, n) => acc + n, ""),
    ).toEqualTypeOf<string>();
    expectTypeOf(
      asyncWords().reduce((acc, text) => acc + text.length, 0),
    ).toEqualTypeOf<Promise<number>>();
  });

  test("groupBy names the groups it was given", () => {
    const parity = (n: number) => (n % 2 === 0 ? "even" : "odd");
    expectTypeOf(numbers().groupBy(parity)).toEqualTypeOf<
      Partial<Record<"even" | "odd", number[]>>
    >();
    expectTypeOf(numbers().groupBy(parity, ["even"]).even).toEqualTypeOf<
      number[]
    >();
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

  test("a resolver's result used as the wrong flow", () => {
    // @ts-expect-error a sync pipeline's toArray is not a Promise
    void Yielded([1]).toArray().then;
  });
});
