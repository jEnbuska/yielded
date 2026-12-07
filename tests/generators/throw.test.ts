import { describe, expect, test } from "vitest";
import { Yielded } from "../../src/index.ts";
import { tracked } from "../utils/inputs.ts";

// #386: a pipeline has `next()` and `return()` only, like the native Iterator
// helpers, which have no `throw()`.

describe("a pipeline has no throw()", () => {
  test("like a native Iterator helper", () => {
    expect(Iterator.from([1]).map(String)).not.toHaveProperty("throw");
  });

  const pipelines = {
    sync: () => Yielded.from([1]).map(String),
    async: () => Yielded.from([1]).awaited().map(String),
    parallel: () => Yielded.from([1]).parallel(2).map(String),
  };

  test.each(Object.entries(pipelines))("%s", (_flow, pipeline) => {
    expect(pipeline()).not.toHaveProperty("throw");
  });
});

// The sync pipeline's iterator is the generator `iterate()` makes, so it has
// `throw()`. Its `yield*` goes to a last step without `throw()`: it closes the
// step and throws a `TypeError`, as `yield*` over a native helper does.
describe("throw() on a sync pipeline's iterator", () => {
  const error = new Error("thrown in");

  function* native<T>(iterator: Iterable<T>) {
    yield* iterator;
  }

  const iteratorOf = (pipeline: Iterable<number>) =>
    pipeline[Symbol.iterator]() as Generator<number>;

  const lastSteps = {
    "the source": (source: Iterable<number>) =>
      iteratorOf(Yielded.from(source)),
    "a native helper": (source: Iterable<number>) =>
      iteratorOf(Yielded.from(source).map((n) => n * 2)),
  };

  test.each(Object.entries(lastSteps))(
    "after %s, closes the source and throws a TypeError",
    (_step, iterate) => {
      const input = tracked([1, 2, 3]);
      const iterator = iterate(input.sync());
      iterator.next();
      expect(() => iterator.throw(error)).toThrow(TypeError);
      expect(input.log).toEqual({ reads: 1, closed: true });
    },
  );

  test("like yield* over a native helper", () => {
    const input = tracked([1, 2, 3]);
    const iterator = native(Iterator.from(input.sync()).map((n) => n * 2));
    iterator.next();
    expect(() => iterator.throw(error)).toThrow(TypeError);
    expect(input.log).toEqual({ reads: 1, closed: true });
  });
});
