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
  nextGetterSources,
  sources,
  steps,
} from "./chains.ts";

const allSources = { ...sources, ...nextGetterSources };

// #396: native parity of sync chains. Each chain runs over `Iterator.from(source)`
// and over `Yielded.from(source)`, and the two must give the same values, the
// same errors at the same step, the same calls on the source, and the same on
// a second read. The sources include two whose `next` is a getter, which
// count how often it's read: `Iterator.from` reads a plain iterator's once,
// and an iterator's own when each consumer starts (#411). Since #411 no
// difference is known: a failing test is a bug.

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
  const source = allSources[sourceName]!(log);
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

describe("sync chains: Yielded.from against Iterator.from", () => {
  for (const sourceName of Object.keys(allSources)) {
    for (const chainSteps of chains) {
      for (const endingName of Object.keys(endings)) {
        const args = [sourceName, chainSteps, endingName] as const;
        for (const [aspect, title] of Object.entries(aspects)) {
          const key = aspect as IAspect;
          test(`${sourceName} › ${chainName(chainSteps, endingName)} › ${title}`, () => {
            const expected = runChain("native", ...args)[key];
            expect(runChain("yielded", ...args)[key]).toEqual(expected);
          });
        }
      }
    }
  }
});
