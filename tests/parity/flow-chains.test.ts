import { describe, expect, test } from "vitest";
import { Yielded } from "../../src/index.ts";
import {
  aspects,
  attempt,
  attemptAsync,
  chainName,
  chains,
  endings,
  type IAspect,
  type IChain,
  type IOutcome,
  newLog,
  orderFree,
  settled,
  sources,
  steps,
  withoutReturn,
} from "./chains.ts";

// #396: the async and parallel flows against the sync flow. Each chain of
// `chains.ts` runs after `awaited()`, `parallel(1)` and `parallel(2)`, and
// must give what the same chain gives in the sync flow, apart from what the
// flow itself changes (docs/topics/flows.md): resolvers return a `Promise`,
// and after `parallel(2)` items arrive in the order they finish in and the
// source is read ahead (`orderFree`). A known difference is `test.fails`,
// named after its ticket or its proposal on #396.

const flows = {
  async: (source: Iterator<string>) => Yielded.from(source).awaited(),
  "parallel(1)": (source: Iterator<string>) => Yielded.from(source).parallel(1),
  "parallel(2)": (source: Iterator<string>) => Yielded.from(source).parallel(2),
};

type IFlow = keyof typeof flows;

/** The chain in the sync flow, as `sync-chains.test.ts` runs it. */
function runSync(
  sourceName: string,
  chainSteps: string[],
  endingName: string,
): IOutcome {
  const log = newLog();
  const base: IChain = Yielded.from(sources[sourceName]!(log));
  const chain = chainSteps.reduce((built, step) => steps[step]!(built), base);
  const run = attempt(() => endings[endingName]!.sync(chain));
  return {
    run: { build: { value: "built" }, run, calls: { ...log } },
    chain: attempt(() => chain.toArray()),
    source: attempt(() => base.toArray()),
  };
}

/** The chain in `flow`, the same way. */
async function runFlow(
  flow: IFlow,
  sourceName: string,
  chainSteps: string[],
  endingName: string,
): Promise<IOutcome> {
  const log = newLog();
  const base: IChain = flows[flow](sources[sourceName]!(log));
  const chain = chainSteps.reduce((built, step) => steps[step]!(built), base);
  const run = await attemptAsync(() => endings[endingName]!.async(chain));
  await settled();
  const calls = { ...log };
  const again = await attemptAsync(() => chain.toArray());
  const source = await attemptAsync(() => base.toArray());
  return {
    run: { build: { value: "built" }, run, calls },
    chain: again,
    source,
  };
}

/**
 * The known difference on `dev` for one test, as the ticket it belongs to,
 * or `undefined` if the flow gives what the sync flow gives.
 */
function knownDifference(
  flow: IFlow,
  sourceName: string,
  chainSteps: string[],
  endingName: string,
  aspect: IAspect,
  sync: IOutcome,
): string | undefined {
  const syncThrew = "error" in (sync.run.run as object);
  if (flow === "async") {
    // #383: the sync `return()` doesn't close the pipeline, so a pipeline
    // with no steps still gives the rest of a source without `return()`.
    // The async `return()` does, and #383's PR (#390) makes sync do the same.
    const byHand = endingName === "next() and return()";
    const noSteps = chainSteps.length === 0;
    return aspect === "chain" &&
      byHand &&
      noSteps &&
      withoutReturn.has(sourceName)
      ? "#383"
      : undefined;
  }
  if (sourceName !== "source that throws") return undefined;
  // #395: `parallel(2)` reads the second item ahead, and its error rejects a
  // resolver that the sync flow settles from the first item alone.
  const readAhead = flow === "parallel(2)" && !syncThrew;
  if (aspect === "run") return readAhead ? "#395" : undefined;
  // #397: after a run that failed, the parallel flow rejects every later
  // read with the same error, where the sync flow gives `[]`.
  return syncThrew || readAhead ? "#397" : undefined;
}

describe("async and parallel chains against the sync flow", () => {
  for (const flow of Object.keys(flows) as IFlow[]) {
    for (const sourceName of Object.keys(sources)) {
      for (const chainSteps of chains) {
        for (const [endingName, { parallel }] of Object.entries(endings)) {
          if (flow !== "async" && !parallel) continue;
          const args = [sourceName, chainSteps, endingName] as const;
          const sync = runSync(...args);
          const compared = (outcome: IOutcome) =>
            flow === "parallel(2)"
              ? orderFree(outcome, !withoutReturn.has(sourceName))
              : outcome;
          let outcome: Promise<IOutcome> | undefined;
          const run = () => (outcome ??= runFlow(flow, ...args));
          for (const [aspect, title] of Object.entries(aspects)) {
            const key = aspect as IAspect;
            const reason = knownDifference(flow, ...args, key, sync);
            const name = `${flow} › ${sourceName} › ${chainName(chainSteps, endingName)} › ${title}`;
            const check = async () => {
              const expected = compared(runSync(...args))[key];
              expect(compared(await run())[key]).toEqual(expected);
            };
            const register = reason ? test.fails : test;
            register(reason ? `${name} (known: ${reason})` : name, check);
          }
        }
      }
    }
  }
});
