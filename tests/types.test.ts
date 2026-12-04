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

const sync = () => Yielded.from([1, 2, 3]);
const awaited = () => Yielded.from([1, 2, 3]).awaited();
const parallel = () => Yielded.from([1, 2, 3]).parallel(2);

describe("sources", () => {
  test("an iterable gives the sync flow", () => {
    expectTypeOf(Yielded.from([1, 2, 3])).toEqualTypeOf<IYielded<number>>();
    expectTypeOf(Yielded.from(new Set(["a"]))).toEqualTypeOf<
      IYielded<string>
    >();
  });

  test("a Promise of an iterable gives the async flow", () => {
    expectTypeOf(Yielded.from(Promise.resolve([1, 2, 3]))).toEqualTypeOf<
      IAsyncYielded<number>
    >();
  });

  test("an async iterable gives the async flow", () => {
    async function* source() {
      yield 1;
    }
    expectTypeOf(Yielded.from(source())).toEqualTypeOf<IAsyncYielded<number>>();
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

  test("the parallel flow has no awaited-only operators", () => {
    expectTypeOf(parallel()).not.toHaveProperty("lift");
    expectTypeOf(parallel()).not.toHaveProperty("sorted");
    expectTypeOf(parallel()).not.toHaveProperty("reversed");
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
      expectTypeOf(sync().batch((acc) => acc.length < 2)).toEqualTypeOf<
        IYielded<number[]>
      >();
    },
    chunkBy: () => {
      expectTypeOf(sync().chunkBy((next) => next % 2)).toEqualTypeOf<
        IYielded<number[]>
      >();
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
    takeLast: () => {
      expectTypeOf(sync().takeLast(1)).toEqualTypeOf<IYielded<number>>();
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
    lift: () => {
      expectTypeOf(
        sync().lift(function* (generator) {
          for (const next of generator) yield String(next);
        }),
      ).toEqualTypeOf<IYielded<string>>();
    },
    sorted: () => {
      expectTypeOf(sync().sorted()).toEqualTypeOf<IYielded<number>>();
      expectTypeOf(sync().sorted((a, b) => a - b)).toEqualTypeOf<
        IYielded<number>
      >();
    },
    reversed: () => {
      expectTypeOf(sync().reversed()).toEqualTypeOf<IYielded<number>>();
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
      // #152: find's predicate gets no index.
      expectTypeOf(sync().find((next) => next > 1)).toEqualTypeOf<
        number | undefined
      >();
      expectTypeOf(sync().find(isOne)).toEqualTypeOf<1 | undefined>();
    },
    maxBy: () => {
      // #152: maxBy's selector gets no index.
      expectTypeOf(sync().maxBy((next) => next)).toEqualTypeOf<number>();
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
      expectTypeOf(sync().return()).toEqualTypeOf<
        IteratorResult<number, void | undefined>
      >();
    },
    throw: () => {
      // Not called: it would throw.
      expectTypeOf<IYielded<number>["throw"]>().returns.toEqualTypeOf<
        IteratorResult<number, void | undefined>
      >();
    },
    [Symbol.iterator]: () => {
      expectTypeOf(sync()[Symbol.iterator]()).toEqualTypeOf<
        Generator<number, void | undefined, void | undefined>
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
        awaited().batch(async (acc) => acc.length < 2),
      ).toEqualTypeOf<IAsyncYielded<number[]>>();
    },
    chunkBy: () => {
      expectTypeOf(awaited().chunkBy(async (next) => next % 2)).toEqualTypeOf<
        IAsyncYielded<number[]>
      >();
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
    takeLast: () => {
      expectTypeOf(awaited().takeLast(1)).toEqualTypeOf<
        IAsyncYielded<number>
      >();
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
    lift: () => {
      expectTypeOf(
        awaited().lift(async function* (generator) {
          for await (const next of generator) yield String(next);
        }),
      ).toEqualTypeOf<IAsyncYielded<string>>();
    },
    sorted: () => {
      expectTypeOf(awaited().sorted()).toEqualTypeOf<IAsyncYielded<number>>();
      expectTypeOf(awaited().sorted((a, b) => a - b)).toEqualTypeOf<
        IAsyncYielded<number>
      >();
    },
    reversed: () => {
      expectTypeOf(awaited().reversed()).toEqualTypeOf<IAsyncYielded<number>>();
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
      // #152: find's predicate gets no index.
      expectTypeOf(awaited().find(async (next) => next > 1)).toEqualTypeOf<
        Promise<number | undefined>
      >();
      expectTypeOf(awaited().find(isOne)).toEqualTypeOf<
        Promise<1 | undefined>
      >();
    },
    maxBy: () => {
      // #152: maxBy's selector gets no index.
      expectTypeOf(awaited().maxBy(async (next) => next)).toEqualTypeOf<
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
      // #152: sumBy doesn't take an async mapper.
      expectTypeOf(awaited().sumBy((next) => next)).toEqualTypeOf<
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
    throw: () => {
      // Not called: it would reject.
      expectTypeOf<IAsyncYielded<number>["throw"]>().returns.toEqualTypeOf<
        Promise<IteratorResult<number, void | undefined>>
      >();
    },
    [Symbol.asyncIterator]: () => {
      expectTypeOf(awaited()[Symbol.asyncIterator]()).toEqualTypeOf<
        AsyncGenerator<number, void | undefined, void | undefined>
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
    batch: () => {
      expectTypeOf(
        parallel().batch(async (acc) => acc.length < 2),
      ).toEqualTypeOf<IParallelYielded<number[]>>();
    },
    chunkBy: () => {
      expectTypeOf(parallel().chunkBy(async (next) => next % 2)).toEqualTypeOf<
        IParallelYielded<number[]>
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
    takeLast: () => {
      expectTypeOf(parallel().takeLast(1)).toEqualTypeOf<
        IParallelYielded<number>
      >();
    },
    takeWhile: () => {
      expectTypeOf(
        parallel().takeWhile(async (next) => next < 2),
      ).toEqualTypeOf<IParallelYielded<number>>();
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
    reduce: () => {
      expectTypeOf(parallel().reduce(async (a, b) => a + b)).toEqualTypeOf<
        Promise<number>
      >();
      expectTypeOf(
        parallel().reduce((acc, next) => acc + next, ""),
      ).toEqualTypeOf<Promise<string>>();
      // A Promise initial value is the accumulator as it is, not awaited.
      const initial = Promise.resolve(0);
      void parallel().reduce((acc) => {
        expectTypeOf(acc).toEqualTypeOf<Promise<number>>();
        return acc;
      }, initial);
      // @ts-expect-error: the accumulator is the Promise, not a number
      void parallel().reduce((acc, next) => acc + next, initial);
    },
    find: () => {
      // #152: find's predicate gets no index.
      expectTypeOf(parallel().find(async (next) => next > 1)).toEqualTypeOf<
        Promise<number | undefined>
      >();
      expectTypeOf(parallel().find(isOne)).toEqualTypeOf<
        Promise<1 | undefined>
      >();
    },
    maxBy: () => {
      // #152: maxBy's selector gets no index.
      expectTypeOf(parallel().maxBy(async (next) => next)).toEqualTypeOf<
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
      // #152: sumBy doesn't take an async mapper.
      expectTypeOf(parallel().sumBy((next) => next)).toEqualTypeOf<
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
        AsyncGenerator<number, void | undefined, void>
      >();
    },
    [Symbol.asyncDispose]: () => {
      expectTypeOf(parallel()[Symbol.asyncDispose]()).toEqualTypeOf<
        Promise<void>
      >();
    },
  } satisfies ITypeTests<IParallelYielded<number>>);
});
