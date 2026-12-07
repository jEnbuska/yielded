// The return type of every public method in every flow. The assertions are
// checked by `pnpm typecheck`; `pnpm test` only runs the calls.
//
// Each flow's cases are keyed by `keyof` its public interface, so a method
// added to `IYielded`, `IAsyncYielded` or `IParallelYielded` without a case
// here fails the type check, and so does a case for a method that's gone.
import { describe, expectTypeOf, test } from "vitest";
import {
  Yielded,
  type IAsyncYielded,
  type IParallelYielded,
  type IYielded,
} from "../src/index.ts";

type ITypeTests<TPipeline> = {
  readonly [K in keyof TPipeline]-?: () => void;
};

function testEach(cases: object) {
  const byKey = cases as Record<PropertyKey, () => void>;
  for (const key of Reflect.ownKeys(byKey)) {
    test(String(key), byKey[key]!);
  }
}

const isOne = (next: number): next is 1 => next === 1;
const isOneAfterFirst = (next: number, index: number): next is 1 =>
  index > 0 && next === 1;

const sync = () => Yielded.from([1, 2, 3]);
const awaited = () => Yielded.from([1, 2, 3]).awaited();
const parallel = () => Yielded.from([1, 2, 3]).parallel(2);

// Like the native Iterator helpers, which have `next()` and `return()` only
// (#386).
test("no pipeline has throw()", () => {
  expectTypeOf<IYielded<number>>().not.toHaveProperty("throw");
  expectTypeOf<IAsyncYielded<number>>().not.toHaveProperty("throw");
  expectTypeOf<IParallelYielded<number>>().not.toHaveProperty("throw");
});

// With no steps, a pipeline has the methods of `Iterator.from(source)`: a
// generator's `throw()`, and `return()` only where the source has one, as
// the language's `Iterator` type says (#404, #411).
test("a pipeline with no steps has the methods of Iterator.from(source)", () => {
  function* generator() {
    yield 1;
  }
  expectTypeOf(Yielded.from(generator()).throw).toEqualTypeOf<
    (error?: unknown) => IteratorResult<number, void | undefined>
  >();
  expectTypeOf(Yielded.from(generator()).return).toEqualTypeOf<
    (value?: undefined) => IteratorResult<number, void | undefined>
  >();
  expectTypeOf(Yielded.from(generator()).map(String)).not.toHaveProperty(
    "throw",
  );
  expectTypeOf(Yielded.from([1]).return).toEqualTypeOf<
    | ((value?: undefined) => IteratorResult<number, void | undefined>)
    | undefined
  >();
});

// What the language does with a pipeline gives its items' type, without
// `throw()` (#386).
describe("iterating a pipeline", () => {
  test("for…of and for await", async () => {
    for (const next of sync().map(String)) {
      expectTypeOf(next).toEqualTypeOf<string>();
    }
    for await (const next of awaited().map(String)) {
      expectTypeOf(next).toEqualTypeOf<string>();
    }
    for await (const next of parallel().map(String)) {
      expectTypeOf(next).toEqualTypeOf<string>();
    }
  });

  test("spread, destructuring and Array.from", () => {
    expectTypeOf([...sync()]).toEqualTypeOf<number[]>();
    const [first, ...rest] = sync();
    // As from a `number[]`, with `noUncheckedIndexedAccess`.
    expectTypeOf(first).toEqualTypeOf<number | undefined>();
    expectTypeOf(rest).toEqualTypeOf<number[]>();
    expectTypeOf(Array.from(sync())).toEqualTypeOf<number[]>();
  });

  test("Array.fromAsync", async () => {
    expectTypeOf(await Array.fromAsync(awaited())).toEqualTypeOf<number[]>();
    expectTypeOf(await Array.fromAsync(parallel())).toEqualTypeOf<number[]>();
  });

  test("yield* in a generator", async () => {
    function* delegate() {
      yield* sync();
    }
    async function* delegateAsync() {
      yield* awaited();
      yield* parallel();
    }
    expectTypeOf([...delegate()]).toEqualTypeOf<number[]>();
    expectTypeOf(await Array.fromAsync(delegateAsync())).toEqualTypeOf<
      number[]
    >();
  });
});

describe("sources", () => {
  function* generator() {
    yield 1;
  }
  async function* asyncGenerator() {
    yield 1;
  }

  test("an iterable gives the sync flow", () => {
    expectTypeOf(Yielded.from([1, 2, 3])).toEqualTypeOf<IYielded<number>>();
    expectTypeOf(Yielded.from(new Set(["a"]))).toEqualTypeOf<
      IYielded<string>
    >();
    expectTypeOf(Yielded.from(new Map([["a", 1]]))).toEqualTypeOf<
      IYielded<[string, number]>
    >();
    // With the generator's `throw()` (#404), checked below.
    expectTypeOf(Yielded.from(generator())).toMatchTypeOf<IYielded<number>>();
    expectTypeOf(Yielded.from("ab")).toEqualTypeOf<IYielded<string>>();
    expectTypeOf(Yielded.from(Iterator.from([1]))).toEqualTypeOf<
      IYielded<number>
    >();
    expectTypeOf(Yielded.from(new Uint8Array(1))).toEqualTypeOf<
      IYielded<number>
    >();
  });

  test("a value both sync and async iterable gives the sync flow (#163)", () => {
    const both = {
      *[Symbol.iterator]() {
        yield "sync";
      },
      async *[Symbol.asyncIterator]() {
        yield "async";
      },
    };
    expectTypeOf(Yielded.from(both)).toEqualTypeOf<IYielded<string>>();
  });

  test("a Promise of an iterable gives the async flow", () => {
    expectTypeOf(Yielded.from(Promise.resolve([1, 2, 3]))).toEqualTypeOf<
      IAsyncYielded<number>
    >();
    expectTypeOf(Yielded.from(Promise.resolve(asyncGenerator()))).toEqualTypeOf<
      IAsyncYielded<number>
    >();
  });

  test("an async iterable gives the async flow", () => {
    expectTypeOf(Yielded.from(asyncGenerator())).toEqualTypeOf<
      IAsyncYielded<number>
    >();
    expectTypeOf(
      Yielded.from({ [Symbol.asyncIterator]: asyncGenerator }),
    ).toEqualTypeOf<IAsyncYielded<number>>();
  });

  test("a plain iterator gives the sync flow, as Iterator.from reads it", () => {
    const iterator = { next: () => ({ done: false as const, value: 1 }) };
    expectTypeOf(Yielded.from(iterator)).toEqualTypeOf<IYielded<number>>();
    expectTypeOf(Yielded.from(Promise.resolve(iterator))).toEqualTypeOf<
      IAsyncYielded<number>
    >();
  });

  test("anything else is not a source", () => {
    const iterator = { next: () => ({ done: true as const, value: 1 }) };
    // Never called: only `pnpm typecheck` checks these.
    const _notSources = () => [
      // @ts-expect-error: an async iterator without [Symbol.asyncIterator]
      Yielded.from({ next: async () => iterator.next() }),
      // @ts-expect-error: a number
      Yielded.from(5),
      // @ts-expect-error: a plain object
      Yielded.from({ a: 1 }),
      // @ts-expect-error: a function
      Yielded.from(() => [1]),
      // @ts-expect-error: null
      Yielded.from(null),
      // @ts-expect-error: undefined
      Yielded.from(undefined),
      // @ts-expect-error: a Promise of a number
      Yielded.from(Promise.resolve(5)),
    ];
  });
});

describe("flow switches", () => {
  test("awaited() gives the async flow and awaits the items", () => {
    expectTypeOf(sync().awaited()).toEqualTypeOf<IAsyncYielded<number>>();
    expectTypeOf(parallel().awaited()).toEqualTypeOf<IAsyncYielded<number>>();
    expectTypeOf(Yielded.from([Promise.resolve(1)]).awaited()).toEqualTypeOf<
      IAsyncYielded<number>
    >();
  });

  test("parallel(n) gives the parallel flow and awaits the items", () => {
    expectTypeOf(sync().parallel(2)).toEqualTypeOf<IParallelYielded<number>>();
    expectTypeOf(awaited().parallel(2)).toEqualTypeOf<
      IParallelYielded<number>
    >();
    expectTypeOf(parallel().parallel(3)).toEqualTypeOf<
      IParallelYielded<number>
    >();
    expectTypeOf(Yielded.from([Promise.resolve(1)]).parallel(2)).toEqualTypeOf<
      IParallelYielded<number>
    >();
  });

  test("the parallel flow has no takeWhile", () => {
    expectTypeOf(parallel()).not.toHaveProperty("takeWhile");
  });

  test("the parallel flow has no batch", () => {
    expectTypeOf(parallel()).not.toHaveProperty("batch");
  });

  test("the parallel flow has no reduce", () => {
    expectTypeOf(parallel()).not.toHaveProperty("reduce");
    // awaited() first, as the migration says.
    expectTypeOf(
      parallel()
        .awaited()
        .reduce(async (acc, next) => acc + next, ""),
    ).toEqualTypeOf<Promise<string>>();
  });

  test("the async flow has no awaited()", () => {
    expectTypeOf(awaited()).not.toHaveProperty("awaited");
  });

  test("the sync flow has no toSortedIncrementally", () => {
    expectTypeOf(sync()).not.toHaveProperty("toSortedIncrementally");
  });
});

describe("sync", () => {
  testEach({
    // Operators
    awaited: () => {
      expectTypeOf(sync().awaited()).toEqualTypeOf<IAsyncYielded<number>>();
    },
    parallel: () => {
      expectTypeOf(sync().parallel(2)).toEqualTypeOf<
        IParallelYielded<number>
      >();
    },
    batch: () => {
      expectTypeOf(
        sync().batch((acc, next, index) => {
          expectTypeOf(acc).toEqualTypeOf<number[]>();
          expectTypeOf(next).toEqualTypeOf<number>();
          expectTypeOf(index).toEqualTypeOf<number>();
          return acc.length < 2;
        }),
      ).toEqualTypeOf<IYielded<number[]>>();
    },
    drop: () => {
      expectTypeOf(sync().drop(1)).toEqualTypeOf<IYielded<number>>();
    },
    dropLast: () => {
      expectTypeOf(sync().dropLast(1)).toEqualTypeOf<IYielded<number>>();
    },
    take: () => {
      expectTypeOf(sync().take(1)).toEqualTypeOf<IYielded<number>>();
    },
    takeWhile: () => {
      expectTypeOf(sync().takeWhile((next) => next < 2)).toEqualTypeOf<
        IYielded<number>
      >();
    },
    filter: () => {
      expectTypeOf(sync().filter((next) => next > 1)).toEqualTypeOf<
        IYielded<number>
      >();
      expectTypeOf(sync().filter(isOne)).toEqualTypeOf<IYielded<1>>();
    },
    map: () => {
      expectTypeOf(sync().map((next) => String(next))).toEqualTypeOf<
        IYielded<string>
      >();
      // The sync flow doesn't await what a callback returns.
      expectTypeOf(sync().map(async (next) => next)).toEqualTypeOf<
        IYielded<Promise<number>>
      >();
    },
    flatMap: () => {
      expectTypeOf(sync().flatMap((next) => [String(next)])).toEqualTypeOf<
        IYielded<string>
      >();
    },
    flat: () => {
      expectTypeOf(Yielded.from([[1], [2]]).flat()).toEqualTypeOf<
        IYielded<number>
      >();
      expectTypeOf(Yielded.from([[[1]], [[2]]]).flat(2)).toEqualTypeOf<
        IYielded<number>
      >();
    },
    tap: () => {
      expectTypeOf(sync().tap(() => {})).toEqualTypeOf<IYielded<number>>();
    },
    mapPairwise: () => {
      expectTypeOf(
        sync().mapPairwise((previous, next) => `${previous}-${next}`),
      ).toEqualTypeOf<IYielded<string>>();
    },

    // Resolvers
    reduce: () => {
      // #38: sync reduce returned a Promise.
      expectTypeOf(sync().reduce((a, b) => a + b)).toEqualTypeOf<number>();
      expectTypeOf(
        sync().reduce((acc, next) => acc + next, ""),
      ).toEqualTypeOf<string>();
      // A Promise initial value is the accumulator as it is, not awaited.
      const initial = Promise.resolve(0);
      expectTypeOf(
        sync().reduce((acc) => {
          expectTypeOf(acc).toEqualTypeOf<Promise<number>>();
          return acc;
        }, initial),
      ).toEqualTypeOf<Promise<number>>();
      // @ts-expect-error: the accumulator is the Promise, not a number
      sync().reduce((acc, next) => acc + next, initial);
    },
    find: () => {
      expectTypeOf(sync().find((next) => next > 1)).toEqualTypeOf<
        number | undefined
      >();
      expectTypeOf(sync().find((_, index) => index > 0)).toEqualTypeOf<
        number | undefined
      >();
      expectTypeOf(sync().find(isOne)).toEqualTypeOf<1 | undefined>();
      expectTypeOf(sync().find(isOneAfterFirst)).toEqualTypeOf<1 | undefined>();
    },
    maxBy: () => {
      expectTypeOf(sync().maxBy((next) => next)).toEqualTypeOf<number>();
      expectTypeOf(sync().maxBy((_, index) => index)).toEqualTypeOf<number>();
      expectTypeOf(sync().maxBy((next) => next, null)).toEqualTypeOf<
        number | null
      >();
    },
    minBy: () => {
      expectTypeOf(sync().minBy((next) => next)).toEqualTypeOf<number>();
      expectTypeOf(sync().minBy((next) => next, null)).toEqualTypeOf<
        number | null
      >();
    },
    some: () => {
      expectTypeOf(sync().some((next) => next > 1)).toEqualTypeOf<boolean>();
    },
    every: () => {
      expectTypeOf(sync().every((next) => next > 1)).toEqualTypeOf<boolean>();
    },
    groupBy: () => {
      expectTypeOf(
        sync().groupBy((next) => (next % 2 ? "odd" : "even")),
      ).toEqualTypeOf<Partial<Record<"odd" | "even", number[]>>>();
      expectTypeOf(
        sync().groupBy((next) => (next % 2 ? "odd" : "even"), ["odd", "even"]),
      ).toEqualTypeOf<
        Record<"odd" | "even", number[]> & Partial<Record<never, number[]>>
      >();
    },
    count: () => {
      expectTypeOf(sync().count()).toEqualTypeOf<number>();
    },
    sumBy: () => {
      expectTypeOf(sync().sumBy((next) => next)).toEqualTypeOf<number>();
    },
    toSorted: () => {
      expectTypeOf(sync().toSorted()).toEqualTypeOf<number[]>();
      expectTypeOf(sync().toSorted((a, b) => a - b)).toEqualTypeOf<number[]>();
    },
    toReversed: () => {
      expectTypeOf(sync().toReversed()).toEqualTypeOf<number[]>();
    },
    toLast: () => {
      expectTypeOf(sync().toLast(1)).toEqualTypeOf<number[]>();
    },
    toArray: () => {
      expectTypeOf(sync().toArray()).toEqualTypeOf<number[]>();
    },
    toSet: () => {
      expectTypeOf(sync().toSet()).toEqualTypeOf<Set<number>>();
    },
    first: () => {
      expectTypeOf(sync().first()).toEqualTypeOf<number | undefined>();
      expectTypeOf(sync().first(null)).toEqualTypeOf<number | null>();
    },
    last: () => {
      expectTypeOf(sync().last()).toEqualTypeOf<number | undefined>();
      expectTypeOf(sync().last(null)).toEqualTypeOf<number | null>();
    },
    consume: () => {
      expectTypeOf(sync().consume()).toEqualTypeOf<void>();
    },
    forEach: () => {
      expectTypeOf(sync().forEach(() => {})).toEqualTypeOf<void>();
    },

    // Iterator protocol
    next: () => {
      expectTypeOf(sync().next()).toEqualTypeOf<
        IteratorResult<number, void | undefined>
      >();
    },
    return: () => {
      // Optional, as on the language's `Iterator` type: with no steps over
      // an array, a pipeline has no `return()` (#411).
      expectTypeOf(sync().return).toEqualTypeOf<
        | ((value?: undefined) => IteratorResult<number, void | undefined>)
        | undefined
      >();
    },
    [Symbol.iterator]: () => {
      expectTypeOf(sync()[Symbol.iterator]()).toEqualTypeOf<
        IteratorObject<number, void | undefined, void | undefined>
      >();
    },
    [Symbol.dispose]: () => {
      expectTypeOf(sync()[Symbol.dispose]()).toEqualTypeOf<void>();
    },
  } satisfies ITypeTests<IYielded<number>>);
});

describe("async", () => {
  testEach({
    // Operators
    parallel: () => {
      expectTypeOf(awaited().parallel(2)).toEqualTypeOf<
        IParallelYielded<number>
      >();
    },
    batch: () => {
      expectTypeOf(
        awaited().batch(async (acc, next, index) => {
          expectTypeOf(acc).toEqualTypeOf<number[]>();
          expectTypeOf(next).toEqualTypeOf<number>();
          expectTypeOf(index).toEqualTypeOf<number>();
          return acc.length < 2;
        }),
      ).toEqualTypeOf<IAsyncYielded<number[]>>();
    },
    drop: () => {
      expectTypeOf(awaited().drop(1)).toEqualTypeOf<IAsyncYielded<number>>();
    },
    dropLast: () => {
      expectTypeOf(awaited().dropLast(1)).toEqualTypeOf<
        IAsyncYielded<number>
      >();
    },
    take: () => {
      expectTypeOf(awaited().take(1)).toEqualTypeOf<IAsyncYielded<number>>();
    },
    takeWhile: () => {
      expectTypeOf(awaited().takeWhile(async (next) => next < 2)).toEqualTypeOf<
        IAsyncYielded<number>
      >();
    },
    filter: () => {
      expectTypeOf(awaited().filter(async (next) => next > 1)).toEqualTypeOf<
        IAsyncYielded<number>
      >();
      expectTypeOf(awaited().filter(isOne)).toEqualTypeOf<IAsyncYielded<1>>();
    },
    map: () => {
      expectTypeOf(awaited().map((next) => String(next))).toEqualTypeOf<
        IAsyncYielded<string>
      >();
      expectTypeOf(awaited().map(async (next) => String(next))).toEqualTypeOf<
        IAsyncYielded<string>
      >();
    },
    flatMap: () => {
      expectTypeOf(
        awaited().flatMap(async (next) => [Promise.resolve(String(next))]),
      ).toEqualTypeOf<IAsyncYielded<string>>();
    },
    flat: () => {
      expectTypeOf(
        Yielded.from([[1], [2]])
          .awaited()
          .flat(),
      ).toEqualTypeOf<IAsyncYielded<number>>();
      expectTypeOf(
        Yielded.from([[[1]], [[2]]])
          .awaited()
          .flat(2),
      ).toEqualTypeOf<IAsyncYielded<number>>();
    },
    tap: () => {
      expectTypeOf(awaited().tap(() => {})).toEqualTypeOf<
        IAsyncYielded<number>
      >();
    },
    mapPairwise: () => {
      expectTypeOf(
        awaited().mapPairwise(async (previous, next) => `${previous}-${next}`),
      ).toEqualTypeOf<IAsyncYielded<string>>();
    },

    // Resolvers
    reduce: () => {
      expectTypeOf(awaited().reduce(async (a, b) => a + b)).toEqualTypeOf<
        Promise<number>
      >();
      expectTypeOf(
        awaited().reduce((acc, next) => acc + next, ""),
      ).toEqualTypeOf<Promise<string>>();
      // A Promise initial value is the accumulator as it is, not awaited.
      const initial = Promise.resolve(0);
      void awaited().reduce((acc) => {
        expectTypeOf(acc).toEqualTypeOf<Promise<number>>();
        return acc;
      }, initial);
      // @ts-expect-error: the accumulator is the Promise, not a number
      void awaited().reduce((acc, next) => acc + next, initial);
    },
    find: () => {
      expectTypeOf(awaited().find(async (next) => next > 1)).toEqualTypeOf<
        Promise<number | undefined>
      >();
      expectTypeOf(awaited().find(async (_, index) => index > 0)).toEqualTypeOf<
        Promise<number | undefined>
      >();
      expectTypeOf(awaited().find(isOne)).toEqualTypeOf<
        Promise<1 | undefined>
      >();
      expectTypeOf(awaited().find(isOneAfterFirst)).toEqualTypeOf<
        Promise<1 | undefined>
      >();
    },
    maxBy: () => {
      expectTypeOf(awaited().maxBy(async (next) => next)).toEqualTypeOf<
        Promise<number>
      >();
      expectTypeOf(awaited().maxBy(async (_, index) => index)).toEqualTypeOf<
        Promise<number>
      >();
      expectTypeOf(awaited().maxBy((next) => next, null)).toEqualTypeOf<
        Promise<number | null>
      >();
    },
    minBy: () => {
      expectTypeOf(awaited().minBy(async (next) => next)).toEqualTypeOf<
        Promise<number>
      >();
      expectTypeOf(awaited().minBy((next) => next, null)).toEqualTypeOf<
        Promise<number | null>
      >();
    },
    some: () => {
      expectTypeOf(awaited().some((next) => next > 1)).toEqualTypeOf<
        Promise<boolean>
      >();
    },
    every: () => {
      expectTypeOf(awaited().every((next) => next > 1)).toEqualTypeOf<
        Promise<boolean>
      >();
    },
    groupBy: () => {
      expectTypeOf(
        awaited().groupBy(async (next) => (next % 2 ? "odd" : "even")),
      ).toEqualTypeOf<Promise<Partial<Record<"odd" | "even", number[]>>>>();
      expectTypeOf(
        awaited().groupBy(
          (next) => (next % 2 ? "odd" : "even"),
          ["odd", "even"],
        ),
      ).toEqualTypeOf<
        Promise<
          Record<"odd" | "even", number[]> & Partial<Record<never, number[]>>
        >
      >();
    },
    count: () => {
      expectTypeOf(awaited().count()).toEqualTypeOf<Promise<number>>();
    },
    sumBy: () => {
      expectTypeOf(awaited().sumBy((next) => next)).toEqualTypeOf<
        Promise<number>
      >();
      expectTypeOf(awaited().sumBy(async (next) => next)).toEqualTypeOf<
        Promise<number>
      >();
    },
    toSorted: () => {
      expectTypeOf(awaited().toSorted()).toEqualTypeOf<Promise<number[]>>();
      expectTypeOf(awaited().toSorted((a, b) => a - b)).toEqualTypeOf<
        Promise<number[]>
      >();
    },
    toSortedIncrementally: () => {
      expectTypeOf(awaited().toSortedIncrementally()).toEqualTypeOf<
        Promise<number[]>
      >();
      expectTypeOf(
        awaited().toSortedIncrementally(async (a, b) => a - b),
      ).toEqualTypeOf<Promise<number[]>>();
    },
    toReversed: () => {
      expectTypeOf(awaited().toReversed()).toEqualTypeOf<Promise<number[]>>();
    },
    toLast: () => {
      expectTypeOf(awaited().toLast(1)).toEqualTypeOf<Promise<number[]>>();
    },
    toArray: () => {
      expectTypeOf(awaited().toArray()).toEqualTypeOf<Promise<number[]>>();
    },
    toSet: () => {
      expectTypeOf(awaited().toSet()).toEqualTypeOf<Promise<Set<number>>>();
    },
    first: () => {
      expectTypeOf(awaited().first()).toEqualTypeOf<
        Promise<number | undefined>
      >();
      expectTypeOf(awaited().first(null)).toEqualTypeOf<
        Promise<number | null>
      >();
    },
    last: () => {
      expectTypeOf(awaited().last()).toEqualTypeOf<
        Promise<number | undefined>
      >();
      expectTypeOf(awaited().last(null)).toEqualTypeOf<
        Promise<number | null>
      >();
    },
    consume: () => {
      expectTypeOf(awaited().consume()).toEqualTypeOf<Promise<void>>();
    },
    forEach: () => {
      expectTypeOf(awaited().forEach(() => {})).toEqualTypeOf<Promise<void>>();
    },

    // Iterator protocol
    next: () => {
      expectTypeOf(awaited().next()).toEqualTypeOf<
        Promise<IteratorResult<number, void | undefined>>
      >();
    },
    return: () => {
      expectTypeOf(awaited().return()).toEqualTypeOf<
        Promise<IteratorResult<number, void | undefined>>
      >();
    },
    [Symbol.asyncIterator]: () => {
      expectTypeOf(awaited()[Symbol.asyncIterator]()).toEqualTypeOf<
        AsyncIteratorObject<number, void | undefined, void | undefined>
      >();
    },
    [Symbol.asyncDispose]: () => {
      expectTypeOf(awaited()[Symbol.asyncDispose]()).toEqualTypeOf<
        Promise<void>
      >();
    },
  } satisfies ITypeTests<IAsyncYielded<number>>);
});

describe("parallel", () => {
  testEach({
    // Operators
    awaited: () => {
      expectTypeOf(parallel().awaited()).toEqualTypeOf<IAsyncYielded<number>>();
    },
    parallel: () => {
      expectTypeOf(parallel().parallel(3)).toEqualTypeOf<
        IParallelYielded<number>
      >();
    },
    drop: () => {
      expectTypeOf(parallel().drop(1)).toEqualTypeOf<
        IParallelYielded<number>
      >();
    },
    dropLast: () => {
      expectTypeOf(parallel().dropLast(1)).toEqualTypeOf<
        IParallelYielded<number>
      >();
    },
    take: () => {
      expectTypeOf(parallel().take(1)).toEqualTypeOf<
        IParallelYielded<number>
      >();
    },
    filter: () => {
      expectTypeOf(parallel().filter(async (next) => next > 1)).toEqualTypeOf<
        IParallelYielded<number>
      >();
      expectTypeOf(parallel().filter(isOne)).toEqualTypeOf<
        IParallelYielded<1>
      >();
    },
    map: () => {
      expectTypeOf(parallel().map((next) => String(next))).toEqualTypeOf<
        IParallelYielded<string>
      >();
      expectTypeOf(parallel().map(async (next) => String(next))).toEqualTypeOf<
        IParallelYielded<string>
      >();
    },
    flatMap: () => {
      expectTypeOf(
        parallel().flatMap(async (next) => [Promise.resolve(String(next))]),
      ).toEqualTypeOf<IParallelYielded<string>>();
    },
    flat: () => {
      expectTypeOf(
        Yielded.from([[1], [2]])
          .parallel(2)
          .flat(),
      ).toEqualTypeOf<IParallelYielded<number>>();
      expectTypeOf(
        Yielded.from([[[1]], [[2]]])
          .parallel(2)
          .flat(2),
      ).toEqualTypeOf<IParallelYielded<number>>();
    },
    tap: () => {
      expectTypeOf(parallel().tap(() => {})).toEqualTypeOf<
        IParallelYielded<number>
      >();
    },
    mapPairwise: () => {
      expectTypeOf(
        parallel().mapPairwise(async (previous, next) => `${previous}-${next}`),
      ).toEqualTypeOf<IParallelYielded<string>>();
    },

    // Resolvers
    find: () => {
      expectTypeOf(parallel().find(async (next) => next > 1)).toEqualTypeOf<
        Promise<number | undefined>
      >();
      expectTypeOf(
        parallel().find(async (_, index) => index > 0),
      ).toEqualTypeOf<Promise<number | undefined>>();
      expectTypeOf(parallel().find(isOne)).toEqualTypeOf<
        Promise<1 | undefined>
      >();
      expectTypeOf(parallel().find(isOneAfterFirst)).toEqualTypeOf<
        Promise<1 | undefined>
      >();
    },
    maxBy: () => {
      expectTypeOf(parallel().maxBy(async (next) => next)).toEqualTypeOf<
        Promise<number>
      >();
      expectTypeOf(parallel().maxBy(async (_, index) => index)).toEqualTypeOf<
        Promise<number>
      >();
      expectTypeOf(parallel().maxBy((next) => next, null)).toEqualTypeOf<
        Promise<number | null>
      >();
    },
    minBy: () => {
      expectTypeOf(parallel().minBy(async (next) => next)).toEqualTypeOf<
        Promise<number>
      >();
      expectTypeOf(parallel().minBy((next) => next, null)).toEqualTypeOf<
        Promise<number | null>
      >();
    },
    some: () => {
      expectTypeOf(parallel().some((next) => next > 1)).toEqualTypeOf<
        Promise<boolean>
      >();
    },
    every: () => {
      expectTypeOf(parallel().every((next) => next > 1)).toEqualTypeOf<
        Promise<boolean>
      >();
    },
    groupBy: () => {
      expectTypeOf(
        parallel().groupBy(async (next) => (next % 2 ? "odd" : "even")),
      ).toEqualTypeOf<Promise<Partial<Record<"odd" | "even", number[]>>>>();
      expectTypeOf(
        parallel().groupBy(
          (next) => (next % 2 ? "odd" : "even"),
          ["odd", "even"],
        ),
      ).toEqualTypeOf<
        Promise<
          Record<"odd" | "even", number[]> & Partial<Record<never, number[]>>
        >
      >();
    },
    count: () => {
      expectTypeOf(parallel().count()).toEqualTypeOf<Promise<number>>();
    },
    sumBy: () => {
      expectTypeOf(parallel().sumBy((next) => next)).toEqualTypeOf<
        Promise<number>
      >();
      expectTypeOf(parallel().sumBy(async (next) => next)).toEqualTypeOf<
        Promise<number>
      >();
    },
    toSorted: () => {
      expectTypeOf(parallel().toSorted()).toEqualTypeOf<Promise<number[]>>();
      expectTypeOf(parallel().toSorted((a, b) => a - b)).toEqualTypeOf<
        Promise<number[]>
      >();
    },
    toSortedIncrementally: () => {
      expectTypeOf(parallel().toSortedIncrementally()).toEqualTypeOf<
        Promise<number[]>
      >();
      expectTypeOf(
        parallel().toSortedIncrementally(async (a, b) => a - b),
      ).toEqualTypeOf<Promise<number[]>>();
    },
    toReversed: () => {
      expectTypeOf(parallel().toReversed()).toEqualTypeOf<Promise<number[]>>();
    },
    toLast: () => {
      expectTypeOf(parallel().toLast(1)).toEqualTypeOf<Promise<number[]>>();
    },
    toArray: () => {
      expectTypeOf(parallel().toArray()).toEqualTypeOf<Promise<number[]>>();
    },
    toSet: () => {
      expectTypeOf(parallel().toSet()).toEqualTypeOf<Promise<Set<number>>>();
    },
    first: () => {
      expectTypeOf(parallel().first()).toEqualTypeOf<
        Promise<number | undefined>
      >();
      expectTypeOf(parallel().first(null)).toEqualTypeOf<
        Promise<number | null>
      >();
    },
    last: () => {
      expectTypeOf(parallel().last()).toEqualTypeOf<
        Promise<number | undefined>
      >();
      expectTypeOf(parallel().last(null)).toEqualTypeOf<
        Promise<number | null>
      >();
    },
    consume: () => {
      expectTypeOf(parallel().consume()).toEqualTypeOf<Promise<void>>();
    },
    forEach: () => {
      expectTypeOf(parallel().forEach(() => {})).toEqualTypeOf<Promise<void>>();
    },

    // Iterator protocol
    [Symbol.asyncIterator]: () => {
      expectTypeOf(parallel()[Symbol.asyncIterator]()).toEqualTypeOf<
        AsyncIteratorObject<number, void | undefined, void>
      >();
    },
    [Symbol.asyncDispose]: () => {
      expectTypeOf(parallel()[Symbol.asyncDispose]()).toEqualTypeOf<
        Promise<void>
      >();
    },
  } satisfies ITypeTests<IParallelYielded<number>>);
});
