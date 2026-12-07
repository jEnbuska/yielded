import { describe, expect, test } from "vitest";
import { Yielded } from "../../src/index.ts";

// #396: native parity of sync chains. Each chain runs over `Iterator.from(source)`
// and over `Yielded.from(source)`, and the two must give the same values, the
// same errors at the same step, the same calls on the source, and the same on
// a second read. The sync operators with a native namesake are the native
// helpers, so a difference comes from `SyncSource`, the runner's dispose and
// abort, or Yielded's own resolvers. A known difference is `test.fails`,
// named after its ticket or its proposal on #396; its fix turns it into `test`.

const VALUES = ["a", "b", "c", "d"];

/** What the chain did to its source. */
interface ISourceLog {
  /** How many times `next()` was called on it. */
  reads: number;
  /** How many times `return()` was called on it. */
  returns: number;
  /** Whether its generator's `finally` ran. */
  finally: boolean;
}

/** Every source is an iterator: arrays, Sets and strings give theirs. */
type ISource = Iterator<string>;

/** Spies on a built-in iterator's `next` and `return`, keeping its prototype. */
function spied<T extends Iterator<string>>(iterator: T, log: ISourceLog): T {
  const { next, return: close } = iterator;
  const spy = iterator as any;
  spy.next = function (...args: []) {
    log.reads++;
    return next.apply(this, args);
  };
  if (close) {
    spy.return = function (...args: []) {
      log.returns++;
      return close.apply(this, args);
    };
  }
  return iterator;
}

function* letters(log: ISourceLog, throwOnRead?: number) {
  try {
    let read = 0;
    for (const value of VALUES) {
      if (++read === throwOnRead) throw new Error("source");
      yield value;
    }
  } finally {
    log.finally = true;
  }
}

/** A plain iterator: `next()` and `return()`, and done once returned. */
function plainIterator(log: ISourceLog): Iterator<string> {
  let index = 0;
  return {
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
}

/** Sources with and without `return()`, each over `VALUES`. */
const sources: Record<string, (log: ISourceLog) => ISource> = {
  // Iterators of arrays, Sets and strings have no `return()`.
  array: (log) => spied(VALUES.values(), log),
  Set: (log) => spied(new Set(VALUES).values(), log),
  string: (log) => spied(VALUES.join("")[Symbol.iterator](), log),
  generator: (log) => spied(letters(log), log),
  "plain iterator": plainIterator,
  // Throws `Error("source")` instead of its second item.
  "source that throws": (log) => spied(letters(log, 2), log),
};

type IChain = any;

/** The operators with a native namesake, each with a callback that uses the counter. */
const steps: Record<string, (chain: IChain) => IChain> = {
  map: (chain) => chain.map((value: string, i: number) => `${value}${i}`),
  filter: (chain) => chain.filter((_: string, i: number) => i !== 1),
  "take(2)": (chain) => chain.take(2),
  "drop(1)": (chain) => chain.drop(1),
  flatMap: (chain) =>
    chain.flatMap((value: string, i: number) => [value, `${value}${i}`]),
};

/** How a chain ends: a resolver, or a stop by hand. */
interface IEnding {
  native: (chain: IChain) => unknown;
  yielded: (chain: IChain) => unknown;
}

const same = (end: (chain: IChain) => unknown): IEnding => ({
  native: end,
  yielded: end,
});

const forEach = (chain: IChain) => {
  const seen: string[] = [];
  chain.forEach((value: string, i: number) => seen.push(`${value}@${i}`));
  return seen;
};

const nextThenReturn = (chain: IChain) => {
  const first = chain.next();
  const returned = chain.return ? chain.return() : "no return()";
  return [first, returned];
};

const forOfBreak = (chain: IChain) => {
  const seen: string[] = [];
  for (const value of chain) {
    seen.push(value);
    break;
  }
  return seen;
};

const endings: Record<string, IEnding> = {
  toArray: same((chain) => chain.toArray()),
  reduce: same((chain) =>
    chain.reduce((acc: string, value: string, i: number) => acc + value + i),
  ),
  forEach: same(forEach),
  some: same((chain) => chain.some((_: string, i: number) => i === 1)),
  every: same((chain) => chain.every((_: string, i: number) => i < 1)),
  find: same((chain) => chain.find((_: string, i: number) => i === 1)),
  // Native has no `first`: `find` of anything is the same stop.
  first: {
    native: (chain) => chain.find(() => true),
    yielded: (chain) => chain.first(),
  },
  "next() and return()": same(nextThenReturn),
  "for...of with break": same(forOfBreak),
};

/** Zero, one or two steps: every chain the table makes. */
const chains: string[][] = [
  [],
  ...Object.keys(steps).map((step) => [step]),
  ...Object.keys(steps).flatMap((first) =>
    Object.keys(steps).map((second) => [first, second]),
  ),
];

/** A value, or the error thrown instead, by type and message. */
function attempt(run: () => unknown) {
  try {
    return { value: run() };
  } catch (error) {
    return error instanceof Error
      ? { error: `${error.constructor.name}: ${error.message}` }
      : { error: `thrown ${String(error)}` };
  }
}

type IFlow = "native" | "yielded";

/**
 * Builds the chain over a new source, runs its ending, then reads the chain
 * again and the pipeline it was built on (`Iterator.from(source)` or
 * `Yielded.from(source)`) again.
 */
function runChain(
  flow: IFlow,
  sourceName: string,
  chainSteps: string[],
  endingName: string,
) {
  const log: ISourceLog = { reads: 0, returns: 0, finally: false };
  const source = sources[sourceName]!(log);
  let base: IChain;
  let chain: IChain;
  const build = attempt(() => {
    base = flow === "native" ? Iterator.from(source) : Yielded.from(source);
    chain = chainSteps.reduce((built, step) => steps[step]!(built), base);
    return "built";
  });
  const run = chain && attempt(() => endings[endingName]![flow](chain));
  const calls = { ...log };
  const again = chain && {
    chain: attempt(() => chain.toArray()),
    source: attempt(() => base.toArray()),
  };
  return { first: { build, run, calls }, again };
}

/** What each test compares, out of what `runChain` gives. */
const aspects = {
  run: {
    title: "gives the same values, errors and calls on the source",
    pick: (outcome: IOutcome) => outcome.first,
  },
  chain: {
    title: "gives the same on a second read of the chain",
    pick: (outcome: IOutcome) => outcome.again?.chain,
  },
  source: {
    title: "gives the same on a second read of the pipeline it's built on",
    pick: (outcome: IOutcome) => outcome.again?.source,
  },
};

type IOutcome = ReturnType<typeof runChain>;

type IAspect = keyof typeof aspects;

/** The sources whose iterator has no `return()`: closing them does nothing. */
const withoutReturn = new Set(["array", "Set", "string"]);

/**
 * The known difference on `dev` for one test, as the ticket or proposal it
 * belongs to, or `undefined` if Yielded gives what native gives.
 */
function knownDifference(
  sourceName: string,
  chainSteps: string[],
  endingName: string,
  aspect: IAspect,
  native: IOutcome,
): string | undefined {
  const byHand = endingName === "next() and return()";
  if (aspect === "run") {
    // With no steps, `Iterator.from` gives the source's own iterator, and
    // those of arrays, Sets and strings have no `return()`. A pipeline
    // always has one.
    const noReturn = withoutReturn.has(sourceName) && chainSteps.length === 0;
    return byHand && noReturn ? "#396 proposal A" : undefined;
  }
  // #357, and #396's proposal A, which takes it in: a resolver or a loop
  // ends by disposing the whole pipeline and aborting the signal that every
  // pipeline from one `Yielded.from` shares, so the source gives nothing to
  // any read after it. Native only calls `return()` on what it read, so a
  // read after it gets what native left in the source. `return()` by hand
  // doesn't dispose on `dev` (#383's PR, #390, changes that), so a pipeline
  // with no steps still gives the rest after it.
  const read = aspects[aspect].pick(native);
  const nativeLeftItems = Array.isArray(read?.value) && read.value.length > 0;
  const returnedByHand = byHand && chainSteps.length === 0;
  return nativeLeftItems && !returnedByHand
    ? "#357, #396 proposal A"
    : undefined;
}

describe("sync chains: Yielded.from against Iterator.from", () => {
  for (const sourceName of Object.keys(sources)) {
    for (const chainSteps of chains) {
      for (const endingName of Object.keys(endings)) {
        const chainName = ["from", ...chainSteps, endingName].join(" › ");
        // Only to decide which tests are known differences: each test runs
        // both again.
        const native = runChain("native", sourceName, chainSteps, endingName);
        for (const [aspect, { title, pick }] of Object.entries(aspects)) {
          const reason = knownDifference(
            sourceName,
            chainSteps,
            endingName,
            aspect as IAspect,
            native,
          );
          const name = `${sourceName} › ${chainName} › ${title}`;
          const check = () => {
            const args = [sourceName, chainSteps, endingName] as const;
            const expected = pick(runChain("native", ...args));
            expect(pick(runChain("yielded", ...args))).toEqual(expected);
          };
          const register = reason ? test.fails : test;
          register(reason ? `${name} (known: ${reason})` : name, check);
        }
      }
    }
  }
});
