import { describe, expect, test } from "vitest";
import { Yielded } from "../../src/index.ts";
import {
  aspects,
  attemptAsync,
  ending,
  endings,
  type IAspect,
  type IChain,
  type IEnding,
  type IOutcome,
  type ISourceLog,
  newLog,
  orderFree,
  recorder,
  settled,
  sources,
} from "./chains.ts";

// #396: an error thrown at each point of a pipeline. The sync flow against
// `Iterator.from`, and the async and parallel flows against sync, as in the
// chain tests: a step's callback, a resolver's callback, the source's
// `next()`, its `return()` and `finally` during an early stop, an error
// while another one is on its way, and the source's `[Symbol.iterator]`. A
// known difference is `test.fails`, named after its ticket or its proposal
// on #396.

const VALUES = ["a", "b", "c", "d"];

const fail = (message: string) => {
  throw new Error(message);
};

/** A generator over `VALUES` whose `finally` throws. */
function* finallyThrows(log: ISourceLog) {
  try {
    for (const value of VALUES) {
      log.reads++;
      yield value;
    }
    log.ended = true;
  } finally {
    log.finally = true;
    fail("finally");
  }
}

/** A plain iterator over `VALUES` whose `return()` throws. */
function returnThrows(log: ISourceLog): Iterator<string> {
  let index = 0;
  return {
    next() {
      log.reads++;
      if (index < VALUES.length)
        return { value: VALUES[index++]!, done: false };
      log.ended = true;
      return { value: undefined, done: true };
    },
    return() {
      log.returns++;
      index = VALUES.length;
      return fail("return");
    },
  };
}

/** A generator over `VALUES` whose `read`-th read throws. */
function* readThrows(
  log: ISourceLog,
  read: number,
  error: { thrown: unknown } = { thrown: new Error("source") },
) {
  try {
    for (const value of VALUES) {
      if (++log.reads === read) throw error.thrown;
      yield value;
    }
    log.ended = true;
  } finally {
    log.finally = true;
  }
}

type ISourceFactory = (log: ISourceLog) => unknown;

const errorSources: Record<string, ISourceFactory> = {
  generator: sources.generator!,
  array: sources.array!,
  "next() throws on the first read": (log) => readThrows(log, 1),
  "next() throws on the second read": (log) => readThrows(log, 2),
  // #397: a falsy error.
  "next() throws undefined": (log) => readThrows(log, 2, { thrown: undefined }),
  "return() throws": returnThrows,
  "finally throws": (log) => finallyThrows(log),
  "[Symbol.iterator] getter throws": () => ({
    get [Symbol.iterator]() {
      return fail("getter");
    },
  }),
  "[Symbol.iterator]() throws": () => ({
    [Symbol.iterator]: () => fail("iterator"),
  }),
  // #398.
  "[Symbol.iterator]() returns a non-object": () => ({
    [Symbol.iterator]: () => 5,
  }),
};

type IStep = (chain: IChain, log: ISourceLog) => IChain;

const throwsAt = (index: number, i: number, message = "callback") => {
  if (i === index) fail(message);
};

const errorSteps: Record<string, IStep[]> = {
  "no steps": [],
  map: [(chain) => chain.map((value: string) => value)],
  "take(1)": [(chain) => chain.take(1)],
  "map throws": [
    (chain) => chain.map((value: string, i: number) => (throwsAt(1, i), value)),
  ],
  "map throws twice": [
    (chain) =>
      chain.map((value: string, i: number) => {
        if (i === 1 || i === 2) fail(`callback ${i}`);
        return value;
      }),
  ],
  "filter throws": [
    (chain) => chain.filter((_: string, i: number) => (throwsAt(1, i), true)),
  ],
  "flatMap throws": [
    (chain) =>
      chain.flatMap((value: string, i: number) => (throwsAt(1, i), [value])),
  ],
  // #397: a falsy error.
  "map throws undefined": [
    (chain) =>
      chain.map((value: string, i: number) => {
        // eslint-disable-next-line no-throw-literal
        if (i === 1) throw undefined;
        return value;
      }),
  ],
  // #399: a plain iterator whose `next()` throws, so `return()` isn't due.
  "flatMap's inner iterator throws": [
    (chain, log) =>
      chain.flatMap((value: string, i: number) =>
        i === 1
          ? {
              next: () => fail("inner"),
              return: () => {
                log.innerReturns++;
                return { value: undefined, done: true };
              },
            }
          : [value],
      ),
  ],
  "flatMap's inner throws": [
    (chain) =>
      chain.flatMap((value: string, i: number) =>
        i === 1
          ? (function* () {
              yield value;
              fail("inner");
            })()
          : [value],
      ),
  ],
};

/** A resolver whose callback throws on the second item. */
const throwing = (
  call: (chain: IChain, cb: IChain) => unknown,
  parallel = true,
) =>
  ending(
    (chain) =>
      call(chain, (...args: unknown[]) => {
        throwsAt(1, args.at(-1) as number);
        return false;
      }),
    { parallel },
  );

const errorEndings: Record<string, IEnding> = {
  ...endings,
  "forEach throws": throwing((chain, cb) => chain.forEach(cb)),
  "reduce throws": throwing(
    (chain, cb) =>
      chain.reduce(
        (acc: string, value: string, i: number) => (cb(value, i), acc + value),
        "",
      ),
    false,
  ),
  "some throws": throwing((chain, cb) => chain.some(cb)),
  "every throws": throwing((chain, cb) =>
    chain.every((v: string, i: number) => (cb(v, i), true)),
  ),
  "find throws": throwing((chain, cb) => chain.find(cb)),
};

const standardEndings = Object.keys(endings);
const callbackEndings = [
  "forEach throws",
  "reduce throws",
  "some throws",
  "every throws",
  "find throws",
];

/** Each point an error can come from: the sources, steps and endings to try. */
const scenarios: Record<
  string,
  { sources: string[]; steps: string[]; endings: string[] }
> = {
  "a step's callback throws": {
    sources: ["generator", "array"],
    steps: [
      "map throws",
      "map throws twice",
      "filter throws",
      "flatMap throws",
      "flatMap's inner throws",
      "flatMap's inner iterator throws",
    ],
    endings: standardEndings,
  },
  "a falsy error is thrown": {
    sources: ["generator", "next() throws undefined"],
    steps: ["map throws undefined", "no steps"],
    endings: standardEndings,
  },
  "a resolver's callback throws": {
    sources: ["generator", "array"],
    steps: ["no steps", "map"],
    endings: callbackEndings,
  },
  "the source's next() throws": {
    sources: [
      "next() throws on the first read",
      "next() throws on the second read",
    ],
    steps: ["no steps", "map", "take(1)"],
    endings: standardEndings,
  },
  "the source's return() or finally throws": {
    sources: ["return() throws", "finally throws"],
    steps: ["no steps", "map", "take(1)"],
    endings: standardEndings,
  },
  "a callback throws, and then closing throws": {
    sources: ["return() throws", "finally throws"],
    steps: ["map throws"],
    endings: standardEndings,
  },
  "a resolver's callback throws, and then closing throws": {
    sources: ["return() throws", "finally throws"],
    steps: ["no steps"],
    endings: callbackEndings,
  },
  "the source's [Symbol.iterator] throws": {
    sources: [
      "[Symbol.iterator] getter throws",
      "[Symbol.iterator]() throws",
      "[Symbol.iterator]() returns a non-object",
    ],
    steps: ["no steps"],
    endings: ["toArray"],
  },
};

const flows = {
  native: (source: any) => Iterator.from(source) as IChain,
  sync: (source: any) => Yielded.from(source) as IChain,
  async: (source: any) => Yielded.from(source).awaited() as IChain,
  "parallel(1)": (source: any) => Yielded.from(source).parallel(1) as IChain,
  "parallel(2)": (source: any) => Yielded.from(source).parallel(2) as IChain,
};

type IFlow = keyof typeof flows;

/** Builds the chain over a new source, runs its ending, then reads both again. */
async function runError(
  flow: IFlow,
  sourceName: string,
  stepsName: string,
  endingName: string,
): Promise<IOutcome> {
  const log = newLog();
  let base: IChain;
  let chain: IChain;
  const built = await attemptAsync(() => {
    base = flows[flow](errorSources[sourceName]!(log));
    chain = errorSteps[stepsName]!.reduce(
      (step, next) => next(step, log),
      base,
    );
    return "built";
  });
  // A chain that can't be built throws the library's own error, worded its
  // own way (#104): compare its type only.
  const build =
    "error" in built ? { error: built.error.replace(/:.*$/s, "") } : built;
  const end = errorEndings[endingName]!;
  const call =
    flow === "native" ? end.native : flow === "sync" ? end.sync : end.async;
  const run = chain && (await attemptAsync(() => call(chain)));
  await settled();
  const calls = { ...log };
  return {
    run: { build, run, calls },
    chain: chain && (await attemptAsync(() => chain.toArray())),
    source: chain && (await attemptAsync(() => base.toArray())),
  };
}

/** The sources whose iterator has no `return()`: closing them does nothing. */
const withoutReturn = new Set(["array"]);

/** Where the error a run settled with came from, by its message. */
function originOf(
  outcome: IOutcome,
  endingName: string,
): "source" | "step" | "resolver" | "close" | "falsy" | undefined {
  const run = outcome.run.run as { error?: string } | undefined;
  const message = run?.error;
  if (!message) return undefined;
  if (message.startsWith("thrown ")) return "falsy";
  if (/source|not a function/.test(message)) return "source";
  if (/callback/.test(message)) {
    return callbackEndings.includes(endingName) ? "resolver" : "step";
  }
  if (/inner/.test(message)) return "step";
  // A generator's `finally` that throws once it's read to the end is an
  // error from its last `next()`; during an early stop, from closing it.
  if (/finally/.test(message) && outcome.run.calls.ended) return "source";
  return "close";
}

/**
 * The runs `parallel(2)` settles differently from sync because it reads the
 * second item ahead, and that item throws (#395). They depend on the step:
 * a `map` whose callback throws on the second item settles the first in
 * time, a `filter` or a `flatMap` doesn't.
 */
const readAheadRuns = new Set(
  [
    ...["generator", "array"].flatMap((sourceName) =>
      [
        "filter throws",
        "flatMap throws",
        "flatMap's inner iterator throws",
      ].flatMap((stepsName) =>
        ["first", "for...of with break"].map((endingName) => [
          sourceName,
          stepsName,
          endingName,
        ]),
      ),
    ),
    ...["no steps", "map"].flatMap((stepsName) =>
      ["first", "for...of with break"].map((endingName) => [
        "next() throws on the second read",
        stepsName,
        endingName,
      ]),
    ),
    ...Object.keys(endings)
      .filter((endingName) => endings[endingName]!.parallel)
      .map((endingName) => [
        "next() throws on the second read",
        "take(1)",
        endingName,
      ]),
    // The callback's error closes the source, and its closing error is lost.
    ...["return() throws", "finally throws"].flatMap((sourceName) =>
      ["first", "for...of with break"].map((endingName) => [
        sourceName,
        "map throws",
        endingName,
      ]),
    ),
  ].map((key) => key.join(" › ")),
);

/** The steps and sources whose error comes on the second item. */
const secondItemSteps = new Set([
  "map throws",
  "map throws twice",
  "filter throws",
  "flatMap throws",
  "flatMap's inner iterator throws",
]);

/**
 * The known difference on `dev` for one test, as the ticket or proposal it
 * belongs to, or `undefined` if the flow gives what its reference gives.
 */
function knownDifference(
  flow: Exclude<IFlow, "native">,
  sourceName: string,
  stepsName: string,
  endingName: string,
  aspect: IAspect,
  reference: IOutcome,
): string | undefined {
  if (flow === "sync") {
    // #398: native throws when it's built, the pipeline when it runs.
    if (sourceName === "[Symbol.iterator]() returns a non-object") {
      return "#398";
    }
    if (aspect === "run") return undefined;
    // #357 and #396's proposal A, as in the chain tests: after the error,
    // native leaves the array's other items, the pipeline gives nothing.
    const read = reference[aspect];
    const nativeLeftItems = Array.isArray(read?.value) && read.value.length > 0;
    const returnedByHand =
      endingName === "next() and return()" && stepsName === "no steps";
    return nativeLeftItems && !returnedByHand
      ? "#357, #396 proposal A"
      : undefined;
  }
  const origin = originOf(reference, endingName);
  if (flow === "async") {
    // #399: the async `flatMap` calls `return()` on an inner iterator whose
    // `next()` threw.
    const innerThrew =
      stepsName === "flatMap's inner iterator throws" && origin === "step";
    return aspect === "run" && innerThrew ? "#399" : undefined;
  }
  const key = [sourceName, stepsName, endingName].join(" › ");
  if (aspect === "run") {
    // #397: the parallel flow loses a falsy error, and resolves.
    if (origin === "falsy") return "#397";
    return flow === "parallel(2)" && readAheadRuns.has(key)
      ? "#395"
      : undefined;
  }
  // #397: a later read rejects again with an error the run went through: one
  // from the source, or from a step, or from closing the source that a
  // parallel `take` awaited. `parallel(2)` also reads the second item ahead,
  // so it goes through that item's error even when sync stops before it. A
  // falsy error isn't kept, so it isn't given again either.
  let replayed = origin;
  const readAhead =
    flow === "parallel(2)" &&
    (origin === undefined || origin === "close") &&
    (secondItemSteps.has(stepsName) ||
      sourceName === "next() throws on the second read");
  if (readAhead) {
    replayed =
      sourceName === "next() throws on the second read" ? "source" : "step";
  }
  const replays =
    aspect === "chain"
      ? replayed === "source" ||
        replayed === "step" ||
        (replayed === "close" && stepsName === "take(1)")
      : replayed === "source";
  if (!replays) return undefined;
  // Fixing #397 flips it, whether #395 reads ahead or not; fixing #398 does
  // too, since the pipeline then fails when it's built.
  if (sourceName === "[Symbol.iterator]() returns a non-object") {
    return "#397 or #398";
  }
  return readAhead ? "#397 (read ahead, #395)" : "#397";
}

/** One test's flow, reference and case, with the reference's outcome. */
interface ICase {
  flow: Exclude<IFlow, "native">;
  reference: IFlow;
  scenario: string;
  args: readonly [string, string, string];
  expected: IOutcome;
}

const cases: ICase[] = [];
for (const flow of ["sync", "async", "parallel(1)", "parallel(2)"] as const) {
  const reference: IFlow = flow === "sync" ? "native" : "sync";
  for (const [scenario, spec] of Object.entries(scenarios)) {
    for (const sourceName of spec.sources) {
      for (const stepsName of spec.steps) {
        for (const endingName of spec.endings) {
          const parallel = flow.startsWith("parallel");
          if (parallel && !errorEndings[endingName]!.parallel) continue;
          const args = [sourceName, stepsName, endingName] as const;
          // Only to decide which tests are known differences: each test
          // runs both again.
          const expected = await runError(reference, ...args);
          cases.push({ flow, reference, scenario, args, expected });
        }
      }
    }
  }
}

describe("errors at each point: sync against native, the flows against sync", () => {
  for (const { flow, reference, scenario, args, expected } of cases) {
    const [sourceName, stepsName, endingName] = args;
    const compared = (outcome: IOutcome) =>
      flow === "parallel(2)"
        ? orderFree(outcome, !withoutReturn.has(sourceName))
        : outcome;
    let outcomes: Promise<[IOutcome, IOutcome]> | undefined;
    const both = () =>
      (outcomes ??= (async () => {
        const before = await runError(reference, ...args);
        return [before, await runError(flow, ...args)];
      })());
    for (const [aspect, title] of Object.entries(aspects)) {
      const key = aspect as IAspect;
      const reason = knownDifference(flow, ...args, key, expected);
      const name = `${flow} against ${reference} › ${scenario} › ${sourceName} › ${stepsName} › ${endingName} › ${title}`;
      const check = async () => {
        const [before, actual] = await both();
        expect(compared(actual)[key]).toEqual(compared(before)[key]);
      };
      const register = reason ? test.fails : test;
      register(reason ? `${name} (known: ${reason})` : name, check);
    }
  }
});
