import { describe, expect, test } from "vitest";
import { Yielded } from "../../src/index.ts";
import {
  aspects,
  attempt,
  attemptAsync,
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

// #396: the async and parallel flows against the sync flow. Each chain of
// `chains.ts` runs after `awaited()`, `parallel(1)` and `parallel(2)`, and
// must give what the same chain gives in the sync flow, apart from what the
// flow itself changes (docs/topics/flows.md): resolvers return a `Promise`,
// and after `parallel(2)` items arrive in the order they finish in and the
// source is read ahead (`orderFree`). A known difference is `test.fails`,
// named after its ticket or its proposal on #396.

/** How a chain ends, in the sync flow and in the others. */
interface IEnding {
  sync: (chain: IChain) => unknown;
  async: (chain: IChain) => Promise<unknown>;
  /** Whether the parallel flow has it. */
  parallel: boolean;
}

const ending = (
  sync: IEnding["sync"],
  async: IEnding["async"] = async (chain) => await sync(chain),
  parallel = true,
): IEnding => ({ sync, async, parallel });

const record = () => {
  const seen: string[] = [];
  return {
    seen,
    callback: (value: string, i: number) => {
      seen.push(`${value}@${i}`);
    },
  };
};

const endings: Record<string, IEnding> = {
  toArray: ending((chain) => chain.toArray()),
  reduce: ending(
    (chain) =>
      chain.reduce((acc: string, value: string, i: number) => acc + value + i),
    undefined,
    // The parallel flow has no `reduce` (flows.md).
    false,
  ),
  forEach: ending(
    (chain) => {
      const { seen, callback } = record();
      chain.forEach(callback);
      return seen;
    },
    async (chain) => {
      const { seen, callback } = record();
      await chain.forEach(callback);
      return seen;
    },
  ),
  some: ending((chain) => chain.some((_: string, i: number) => i === 1)),
  every: ending((chain) => chain.every((_: string, i: number) => i < 1)),
  find: ending((chain) => chain.find((_: string, i: number) => i === 1)),
  first: ending((chain) => chain.first()),
  "next() and return()": ending(
    (chain) => [chain.next(), chain.return()],
    async (chain) => [await chain.next(), await chain.return()],
    // The parallel flow has no `next()` or `return()` (#355 documents it).
    false,
  ),
  "for...of with break": ending(
    (chain) => {
      const seen: string[] = [];
      for (const value of chain) {
        seen.push(value);
        break;
      }
      return seen;
    },
    async (chain) => {
      const seen: string[] = [];
      for await (const value of chain) {
        seen.push(value);
        break;
      }
      return seen;
    },
  ),
};

const flows = {
  async: (source: Iterator<string>) => Yielded.from(source).awaited(),
  "parallel(1)": (source: Iterator<string>) => Yielded.from(source).parallel(1),
  "parallel(2)": (source: Iterator<string>) => Yielded.from(source).parallel(2),
};

type IFlow = keyof typeof flows;

/** Lets what closes after a resolver settles finish closing. */
const settled = () => new Promise((resolve) => setImmediate(resolve));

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
 * What `parallel(2)` is compared on. Its items arrive in the order they
 * finish in, so which items `take`, `drop`, `find` and the counters land on
 * depends on it (parallel-order.md; #353 documents it for each method), and
 * it reads the source ahead, by more than one item behind a `filter`, maybe
 * to its end (parallel-order.md#reading-ahead). So it's compared on its
 * errors, on whether it leaves the source open or closes it twice, and on
 * the second reads; `parallel(1)` checks the values, the counters and every
 * call on the source.
 */
function orderFree(outcome: IOutcome, sourceName: string) {
  const { build, run, calls } = outcome.run;
  const result = run as { error?: string };
  return {
    ...outcome,
    run: {
      build,
      run: result.error ? result : { value: "in the order items finish" },
      calls: {
        // Read ahead to its end, a source ends instead of being closed, and
        // arrays', Sets' and strings' iterators have nothing to close.
        leftOpen:
          !withoutReturn.has(sourceName) && !calls.returns && !calls.ended,
        closedTwice: calls.returns > 1,
        finally: calls.finally,
      },
    },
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
            flow === "parallel(2)" ? orderFree(outcome, sourceName) : outcome;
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
