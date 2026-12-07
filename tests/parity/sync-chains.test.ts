import { describe, expect, test } from "vitest";
import { Yielded } from "../../src/index.ts";
import {
  aspects,
  attempt,
  chainName,
  chains,
  endings,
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
  const run =
    chain &&
    attempt(() =>
      endings[endingName]![flow === "native" ? "native" : "sync"](chain),
    );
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
): string | undefined {
  if (aspect !== "run") return undefined;
  // With no steps, `Iterator.from` gives the source's own iterator, and
  // those of arrays, Sets and strings have no `return()`. A pipeline
  // always has one.
  const byHand = endingName === "next() and return()";
  const noReturn = withoutReturn.has(sourceName) && chainSteps.length === 0;
  return byHand && noReturn ? "#396 proposal A" : undefined;
}

describe("sync chains: Yielded.from against Iterator.from", () => {
  for (const sourceName of Object.keys(sources)) {
    for (const chainSteps of chains) {
      for (const endingName of Object.keys(endings)) {
        const args = [sourceName, chainSteps, endingName] as const;
        for (const [aspect, title] of Object.entries(aspects)) {
          const key = aspect as IAspect;
          const reason = knownDifference(...args, key);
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
