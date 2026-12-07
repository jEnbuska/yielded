import { describe, expect, test } from "vitest";
import { Yielded } from "../../src/index.ts";
import {
  aspects,
  attempt,
  chainName,
  chains,
  type IAspect,
  type IChain,
  type IOutcome,
  newLog,
  sources,
  steps,
  withoutReturn,
} from "./chains.ts";

// #396: native parity of sync chains. Each chain runs over `Iterator.from(source)`
// and over `Yielded.from(source)`, and the two must give the same values, the
// same errors at the same step, the same calls on the source, and the same on
// a second read. The sync operators with a native namesake are the native
// helpers, so a difference comes from `SyncSource`, the runner's dispose and
// abort, or Yielded's own resolvers. A known difference is `test.fails`,
// named after its ticket or its proposal on #396; its fix turns it into `test`.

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
): IOutcome {
  const log = newLog();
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
  return {
    run: { build, run, calls },
    chain: chain && attempt(() => chain.toArray()),
    source: chain && attempt(() => base.toArray()),
  };
}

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
  const read = native[aspect];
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
        const args = [sourceName, chainSteps, endingName] as const;
        // Only to decide which tests are known differences: each test runs
        // both again.
        const native = runChain("native", ...args);
        for (const [aspect, title] of Object.entries(aspects)) {
          const key = aspect as IAspect;
          const reason = knownDifference(...args, key, native);
          const name = `${sourceName} › ${chainName(chainSteps, endingName)} › ${title}`;
          const check = () => {
            const expected = runChain("native", ...args)[key];
            expect(runChain("yielded", ...args)[key]).toEqual(expected);
          };
          const register = reason ? test.fails : test;
          register(reason ? `${name} (known: ${reason})` : name, check);
        }
      }
    }
  }
});
