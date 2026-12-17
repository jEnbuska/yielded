import { describe, expect, test } from "vitest";
import { Yielded, type ICreateOperator } from "../src/index.ts";
import { later, tracked, trackedAsync } from "./utils.ts";

// The `signal` option: Yielded(source, …operators, { signal }).

/** Untyped, for the blocks whose operators are spread. */
const parallel = Yielded.parallel as (
  count: number,
  ...operators: ICreateOperator<any>[]
) => ICreateOperator<any>;

describe("a sync source", () => {
  test("rejects with the signal's reason at the read after the abort, and closes the source", async () => {
    const controller = new AbortController();
    const { source, log } = tracked();
    const seen: number[] = [];
    const pipeline = Yielded(
      source,
      Yielded.tap((n) => {
        seen.push(n);
        if (n === 2) controller.abort();
      }),
      { signal: controller.signal },
    );
    const error = await pipeline.toArray().catch((reason: unknown) => reason);
    expect(error).toBe(controller.signal.reason);
    expect(error).toHaveProperty("name", "AbortError");
    expect(seen).toEqual([1, 2]);
    expect(log).toEqual({ reads: 2, closed: true });
  });

  test("reads nothing when the signal is aborted already", async () => {
    const reason = new Error("stop");
    const { source, log } = tracked();
    const pipeline = Yielded(source, { signal: AbortSignal.abort(reason) });
    await expect(pipeline.toArray()).rejects.toBe(reason);
    expect(log.reads).toBe(0);
  });
});

describe("async work", () => {
  test("rejects with the signal's reason once what is running has settled", async () => {
    const controller = new AbortController();
    const { source, log } = tracked();
    const settled: number[] = [];
    const result = Yielded(
      source,
      Yielded.resolve(Yielded.map((n) => later(n, n === 2 ? 60 : 1))),
      Yielded.tap((n) => settled.push(n)),
      { signal: controller.signal },
    ).toArray();
    setTimeout(() => controller.abort(), 20);
    const error = await result.catch((reason: unknown) => reason);
    expect(error).toBe(controller.signal.reason);
    expect(error).toHaveProperty("name", "AbortError");
    // Item 2 was running at the abort: it is waited for, and then dropped.
    expect(settled).toEqual([1]);
    expect(log).toEqual({ reads: 2, closed: true });
  });

  test("an abort while a sync operator has items left stops them", async () => {
    const controller = new AbortController();
    const seen: number[] = [];
    const result = Yielded(
      [[1, 2, 3]],
      Yielded.flat(),
      Yielded.tap((n) => {
        seen.push(n);
        if (n === 2) controller.abort("enough");
      }),
      { signal: controller.signal },
    ).toArray();
    await expect(result).rejects.toBe("enough");
    expect(seen).toEqual([1, 2]);
  });

  test("return() waits for the read that is running, then closes the source", async () => {
    const { source, log } = trackedAsync();
    const pipeline = Yielded(source, Yielded.drop(0));
    const reading = pipeline.next();
    const closing = pipeline.return();
    expect(await reading).toEqual({ done: false, value: 1 });
    expect(await closing).toEqual({ done: true, value: undefined });
    expect(log).toEqual({ reads: 1, closed: true });
  });

  test("stops reading an async source", async () => {
    const controller = new AbortController();
    const { source, log } = trackedAsync();
    const result = Yielded(
      source,
      Yielded.tap((n) => {
        if (n === 3) controller.abort("enough");
      }),
      { signal: controller.signal },
    ).consume();
    await expect(result).rejects.toBe("enough");
    expect(log).toEqual({ reads: 3, closed: true });
  });

  test("stops a parallel block", async () => {
    const controller = new AbortController();
    const { source, log } = tracked();
    const result = Yielded(
      source,
      Yielded.parallel(2, Yielded.resolve(Yielded.map((n) => later(n, 10)))),
      { signal: controller.signal },
    ).consume();
    setTimeout(() => controller.abort(), 35);
    const error = await result.catch((reason: unknown) => reason);
    expect(error).toBe(controller.signal.reason);
    const readsAtAbort = log.reads;
    await later(undefined, 40);
    expect(log.reads).toBe(readsAtAbort);
    expect(log.closed).toBe(true);
  });

  test.each([
    ["a block", Yielded.parallel],
    [
      "a block in a block",
      (count: number, ...operators: ICreateOperator<any>[]) =>
        parallel(1, parallel(count, ...operators)),
    ],
    [
      "a block in a resolve",
      (count: number, ...operators: ICreateOperator<any>[]) =>
        Yielded.resolve(parallel(count, ...operators)),
    ],
  ] as [string, typeof parallel][])(
    "%s calls no further callback after the abort, and rejects once one item has settled",
    async (_name, block) => {
      const controller = new AbortController();
      const { source, log } = tracked();
      const calls: string[] = [];
      const settled: number[] = [];
      const step = (name: string) =>
        Yielded.resolve(
          Yielded.map(async (n: number) => {
            calls.push(`${name} ${n}`);
            await later(undefined, n * 20);
            settled.push(n);
            return n;
          }),
        );
      const result = Yielded(source, block(2, step("first"), step("second")), {
        signal: controller.signal,
      }).toArray();
      setTimeout(() => controller.abort(), 5);
      const error = await result.catch((reason: unknown) => reason);
      expect(error).toBe(controller.signal.reason);
      expect(settled).toEqual([1]);
      expect(log.closed).toBe(true);
      await later(undefined, 60);
      expect(calls).toEqual(["first 1", "first 2"]);
    },
  );

  test("rejects without reading when the signal is aborted already", async () => {
    const { source, log } = trackedAsync();
    const result = Yielded(source, { signal: AbortSignal.abort() }).toArray();
    await expect(result).rejects.toHaveProperty("name", "AbortError");
    expect(log.reads).toBe(0);
  });
});

describe("the option", () => {
  test("no signal, or undefined, gives a pipeline nothing aborts", async () => {
    expect(await Yielded([1], {}).toArray()).toEqual([1]);
    expect(await Yielded([1], { signal: undefined }).toArray()).toEqual([1]);
    expect(await Yielded([1], Yielded.take(1), undefined).toArray()).toEqual([
      1,
    ]);
  });

  test("a signal that isn't an AbortSignal throws a TypeError when Yielded is called", () => {
    const signal = {} as AbortSignal;
    expect(() => Yielded([1], { signal })).toThrow(TypeError);
    expect(() => Yielded([1], { signal })).toThrow("signal must be");
  });

  test("a pipeline that finished doesn't hear a later abort", async () => {
    const controller = new AbortController();
    const result = await Yielded([1, 2], {
      signal: controller.signal,
    }).toArray();
    controller.abort();
    expect(result).toEqual([1, 2]);
  });
});
