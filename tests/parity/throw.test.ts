import { describe, expect, test } from "vitest";
import { Yielded } from "../../src/index.ts";
import { attemptAsync, type IChain } from "./chains.ts";

// #396: `throw()` against native. A pipeline's `throw()`, or its iterator's,
// in every flow, compared with `Iterator.from` for the sync flow and with the
// sync flow for the others. Natively, `throw()` exists only where
// `Iterator.from` returns the source itself, a generator, with no steps:
// helpers have none, and neither has the wrapper of a plain iterator.
// Since #386, a pipeline has no `throw()`. A known difference is
// `test.fails`, named after what has to change for it to pass: #396's
// proposal D (the iterator of a pipeline is the pipeline itself), and #404
// (a pipeline with no steps forwards `throw()` to its source).

/** What a run did to its source. */
interface IThrowLog {
  reads: number;
  returns: number;
  /** `throw()` calls that reached the source. */
  throws: number;
  /** Errors the source caught and went on after. */
  caught: number;
  finally: boolean;
}

const newLog = (): IThrowLog => ({
  reads: 0,
  returns: 0,
  throws: 0,
  caught: 0,
  finally: false,
});

const VALUES = ["a", "b", "c", "d"];

function* letters(log: IThrowLog, catches: boolean) {
  try {
    for (const value of VALUES) {
      log.reads++;
      try {
        yield value;
      } catch (error) {
        if (!catches) throw error;
        log.caught++;
        yield "caught";
      }
    }
  } finally {
    log.finally = true;
  }
}

/** A generator, with its `throw` and `return` counted. */
function counted(generator: Generator<string>, log: IThrowLog) {
  const spy = generator as any;
  const { throw: raise, return: close } = generator;
  spy.throw = function (error: unknown) {
    log.throws++;
    return raise.call(this, error);
  };
  spy.return = function (value: unknown) {
    log.returns++;
    return close.call(this, value);
  };
  return generator;
}

function plainIterator(log: IThrowLog, withThrow: boolean): Iterator<string> {
  let index = 0;
  const iterator: Iterator<string> = {
    next() {
      log.reads++;
      return index < VALUES.length
        ? { value: VALUES[index++]!, done: false }
        : { value: undefined, done: true };
    },
    return() {
      log.returns++;
      index = VALUES.length;
      return { value: undefined, done: true };
    },
  };
  if (withThrow) {
    iterator.throw = () => {
      log.throws++;
      log.caught++;
      return { value: "caught", done: false };
    };
  }
  return iterator;
}

const sources: Record<string, (log: IThrowLog) => Iterator<string>> = {
  "generator that catches": (log) => counted(letters(log, true), log),
  "generator that doesn't catch": (log) => counted(letters(log, false), log),
  // An array's iterator has no `throw()` or `return()`.
  array: (log) => {
    const iterator = VALUES.values();
    const next = iterator.next;
    (iterator as any).next = function () {
      log.reads++;
      return next.call(this);
    };
    return iterator;
  },
  // `Iterator.from` wraps a plain iterator, and the wrapper has no `throw()`.
  "plain iterator with throw()": (log) => plainIterator(log, true),
  "plain iterator": (log) => plainIterator(log, false),
};

const chainSteps: Record<string, (chain: IChain) => IChain> = {
  "no steps": (chain) => chain,
  map: (chain) => chain.map((value: string) => value),
};

/** Where `throw()` is called. */
const targets = {
  "the pipeline": (chain: IChain) => chain,
  "its iterator": (chain: IChain, async: boolean) =>
    async ? chain[Symbol.asyncIterator]() : chain[Symbol.iterator](),
};

/** How much is read before `throw()`. */
const moments: Record<string, number> = {
  "before the first read": 0,
  "after one read": 1,
  "after done": VALUES.length + 1,
};

const flows = {
  native: (source: Iterator<string>) => Iterator.from(source) as IChain,
  sync: (source: Iterator<string>) => Yielded.from(source) as IChain,
  async: (source: Iterator<string>) => Yielded.from(source).awaited() as IChain,
  "parallel(1)": (source: Iterator<string>) =>
    Yielded.from(source).parallel(1) as IChain,
};

type IFlow = keyof typeof flows;

const settled = () => new Promise((resolve) => setImmediate(resolve));

/**
 * Reads `moment`'s items, calls `throw(error)` on the target if it has one,
 * then `next()`, then reads the chain and the pipeline it's built on again.
 */
async function runThrow(
  flow: IFlow,
  sourceName: string,
  stepsName: string,
  targetName: keyof typeof targets,
  momentName: string,
) {
  const log = newLog();
  const base = flows[flow](sources[sourceName]!(log));
  const chain = chainSteps[stepsName]!(base);
  const isAsync = flow !== "native" && flow !== "sync";
  const target = targets[targetName](chain, isAsync);
  const read = [];
  for (let i = 0; i < moments[momentName]!; i++) {
    read.push(await attemptAsync(() => target.next()));
  }
  const hasThrow = typeof target.throw === "function";
  const thrown = hasThrow
    ? await attemptAsync(() => target.throw(new Error("thrown")))
    : "no throw()";
  const next = await attemptAsync(() => target.next());
  await settled();
  const calls = { ...log };
  return {
    run: { read, thrown, next, calls },
    chain: await attemptAsync(() => chain.toArray()),
    source: await attemptAsync(() => base.toArray()),
  };
}

const generators = new Set([
  "generator that catches",
  "generator that doesn't catch",
]);

/**
 * What has to change on `dev` for one test to pass, or `undefined` if it
 * passes now.
 */
function knownDifference(
  flow: Exclude<IFlow, "native">,
  sourceName: string,
  stepsName: string,
  targetName: keyof typeof targets,
  momentName: string,
): string | undefined {
  const onIterator = targetName === "its iterator";
  if (flow === "sync") {
    // Native forwards to a generator's own `throw()` when there are no
    // steps; a pipeline has none.
    const forwards = stepsName === "no steps" && generators.has(sourceName);
    // The iterator is a separate generator, with a `throw()` of its own.
    // Since #383, `next()` on the pipeline reads through that generator too,
    // which stays done: native's wrapper of an iterator with no steps passes
    // a `next()` after done on to the source, which reads it again.
    const readsAfterDone =
      !onIterator && stepsName === "no steps" && momentName === "after done";
    const needs = [
      ...(onIterator || (readsAfterDone && !forwards)
        ? ["#396 proposal D"]
        : []),
      ...(forwards ? ["#404"] : []),
    ];
    return needs.length ? needs.join(" and ") : undefined;
  }
  // `awaited()` and `parallel()` are steps, so these compare only with steps,
  // where neither flow's pipeline has `throw()`. On the iterator, read to the
  // end or not started, the flows agree.
  if (!onIterator || momentName !== "after one read") return undefined;
  // The sync iterator throws a `TypeError` from `yield*` over a helper with
  // no `throw()`; the async one throws the error and closes the pipeline.
  return "#396 proposal D";
}

describe("throw() against native, and the flows against sync", () => {
  for (const flow of ["sync", "async", "parallel(1)"] as const) {
    const reference: IFlow = flow === "sync" ? "native" : "sync";
    for (const sourceName of Object.keys(sources)) {
      // `awaited()` and `parallel()` are steps: a pipeline after them has
      // steps, and is compared with a sync pipeline that has steps too.
      const stepsNames = flow === "sync" ? Object.keys(chainSteps) : ["map"];
      for (const stepsName of stepsNames) {
        for (const targetName of Object.keys(targets) as Array<
          keyof typeof targets
        >) {
          // The parallel flow has no `next()`, `return()` or `throw()` (#355).
          if (flow === "parallel(1)" && targetName === "the pipeline") continue;
          for (const momentName of Object.keys(moments)) {
            const args = [
              sourceName,
              stepsName,
              targetName,
              momentName,
            ] as const;
            const reason = knownDifference(flow, ...args);
            const name = `${flow} against ${reference} › ${sourceName} › ${stepsName} › throw() on ${targetName} ${momentName}`;
            const check = async () => {
              const expected = await runThrow(reference, ...args);
              expect(await runThrow(flow, ...args)).toEqual(expected);
            };
            const register = reason ? test.fails : test;
            register(reason ? `${name} (known: ${reason})` : name, check);
          }
        }
      }
    }
  }
});
