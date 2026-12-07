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

// #406: a sync pipeline is its own iterator, as a native helper is. Its
// iterator was a generator of its own, with a `throw()`.
describe("a sync pipeline's iterator", () => {
  test("is the pipeline itself, as a native helper's is", () => {
    const native = Iterator.from([1, 2, 3]).map((n) => n * 2);
    expect(native[Symbol.iterator]()).toBe(native);

    const pipeline = Yielded.from([1, 2, 3]).map((n) => n * 2);
    expect(pipeline[Symbol.iterator]()).toBe(pipeline);
  });

  test("has no throw(), as a native helper's has none", () => {
    const native = Iterator.from([1, 2, 3]).map((n) => n * 2);
    expect(native[Symbol.iterator]()).not.toHaveProperty("throw");

    const pipeline = Yielded.from([1, 2, 3]).map((n) => n * 2);
    expect(pipeline[Symbol.iterator]()).not.toHaveProperty("throw");
  });

  // `yield*` passes `throw()` on to the iterator it delegates to, or, when
  // that has none, closes it and throws a `TypeError`.
  test("under yield*, throw() closes the source and throws a TypeError, as with a native helper", () => {
    const error = new Error("thrown in");
    function* delegate<T>(iterable: Iterable<T>) {
      yield* iterable;
    }

    const nativeInput = tracked([1, 2, 3]);
    const native = delegate(
      Iterator.from(nativeInput.sync()).map((n) => n * 2),
    );
    expect(native.next()).toStrictEqual({ value: 2, done: false });
    expect(() => native.throw(error)).toThrow(TypeError);
    expect(nativeInput.log).toEqual({ reads: 1, closed: true });

    const input = tracked([1, 2, 3]);
    const pipeline = delegate(Yielded.from(input.sync()).map((n) => n * 2));
    expect(pipeline.next()).toStrictEqual({ value: 2, done: false });
    expect(() => pipeline.throw(error)).toThrow(TypeError);
    expect(input.log).toEqual({ reads: 1, closed: true });
  });
});
