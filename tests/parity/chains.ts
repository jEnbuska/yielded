// The tables the parity tests share (#396): the sources, the steps, and the
// chains they make. Each source logs what a chain does to it.
//
// A known difference is `test.fails`, and its title names what fixes it:
// "#1 and #2" needs both. Once it's fixed, the test fails, and the fix
// turns it into a plain `test`.

const VALUES = ["a", "b", "c", "d"];

/** What a chain did to its source. */
export interface ISourceLog {
  /** How many times `next()` was called on it. */
  reads: number;
  /** How many times `return()` was called on it. */
  returns: number;
  /** Whether its generator's `finally` ran. */
  finally: boolean;
  /** Whether it gave `done`: it ended without being closed. */
  ended: boolean;
  /** How many times `return()` was called on a `flatMap`'s inner iterator. */
  innerReturns: number;
  /** How many times its `next` was read, for the sources whose `next` is a getter. */
  nextReads: number;
}

export function newLog(): ISourceLog {
  return {
    reads: 0,
    returns: 0,
    finally: false,
    ended: false,
    innerReturns: 0,
    nextReads: 0,
  };
}

/** Every source is an iterator: arrays, Sets and strings give theirs. */
type ISource = Iterator<string>;

/** Spies on a built-in iterator's `next` and `return`, keeping its prototype. */
function spied<T extends Iterator<string>>(iterator: T, log: ISourceLog): T {
  const { next, return: close } = iterator;
  const spy = iterator as any;
  spy.next = function (...args: []) {
    log.reads++;
    const result = next.apply(this, args);
    if (result.done) log.ended = true;
    return result;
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
      if (index < VALUES.length)
        return { value: VALUES[index++]!, done: false };
      log.ended = true;
      return { value: undefined, done: true };
    },
    return() {
      log.returns++;
      index = VALUES.length;
      return { value: undefined, done: true };
    },
  };
}

/** Sources with and without `return()`, each over `VALUES`. */
export const sources: Record<string, (log: ISourceLog) => ISource> = {
  // Iterators of arrays, Sets and strings have no `return()`.
  array: (log) => spied(VALUES.values(), log),
  Set: (log) => spied(new Set(VALUES).values(), log),
  string: (log) => spied(VALUES.join("")[Symbol.iterator](), log),
  generator: (log) => spied(letters(log), log),
  "plain iterator": plainIterator,
  // Throws `Error("source")` instead of its second item.
  "source that throws": (log) => spied(letters(log, 2), log),
};

/** `iterator`, with its `next` read through a getter that counts the reads. */
function nextByGetter(iterator: Iterator<string>, log: ISourceLog) {
  const { next, return: close } = iterator;
  return Object.defineProperty({ return: close }, "next", {
    get() {
      log.nextReads++;
      return next;
    },
    enumerable: true,
  }) as Iterator<string>;
}

/**
 * Sources whose `next` is a getter (#411). `Iterator.from` wraps a plain
 * iterator and reads its `next` once; it returns an iterator that inherits
 * from `Iterator.prototype` as it is, and each consumer reads its `next` when
 * it starts. Only the sync flow is compared on them.
 */
export const nextGetterSources: Record<string, (log: ISourceLog) => ISource> = {
  "plain iterator whose next is a getter": (log) =>
    nextByGetter(plainIterator(log), log),
  "iterator whose next is a getter": (log) =>
    Object.setPrototypeOf(
      nextByGetter(plainIterator(log), log),
      Iterator.prototype,
    ),
};

/** The sources whose iterator has no `return()`: closing them does nothing. */
export const withoutReturn = new Set(["array", "Set", "string"]);

/** A chain of any flow, native or Yielded. */
export type IChain = any;

/** The operators with a native namesake, each with a callback that uses the counter. */
export const steps: Record<string, (chain: IChain) => IChain> = {
  map: (chain) => chain.map((value: string, i: number) => `${value}${i}`),
  filter: (chain) => chain.filter((_: string, i: number) => i !== 1),
  "take(2)": (chain) => chain.take(2),
  "drop(1)": (chain) => chain.drop(1),
  flatMap: (chain) =>
    chain.flatMap((value: string, i: number) => [value, `${value}${i}`]),
};

/** How a chain ends: natively, in the sync flow, and in the others. */
export interface IEnding {
  native: (chain: IChain) => unknown;
  sync: (chain: IChain) => unknown;
  async: (chain: IChain) => Promise<unknown>;
  /** Whether the parallel flow has it. */
  parallel: boolean;
}

/** An ending that's the same call natively and in the sync flow. */
export const ending = (
  sync: IEnding["sync"],
  {
    async = async (chain: IChain) => await sync(chain),
    native = sync,
    parallel = true,
  }: Partial<Omit<IEnding, "sync">> = {},
): IEnding => ({ native, sync, async, parallel });

/** A callback that records each item with its counter. */
export const recorder = () => {
  const seen: string[] = [];
  const callback = (value: string, i: number) => {
    seen.push(`${value}@${i}`);
  };
  return { seen, callback };
};

/** The resolvers and the stops by hand a chain ends in. */
export const endings: Record<string, IEnding> = {
  toArray: ending((chain) => chain.toArray()),
  reduce: ending(
    (chain) =>
      chain.reduce((acc: string, value: string, i: number) => acc + value + i),
    // The parallel flow has no `reduce` (flows.md).
    { parallel: false },
  ),
  forEach: ending(
    (chain) => {
      const { seen, callback } = recorder();
      chain.forEach(callback);
      return seen;
    },
    {
      async: async (chain) => {
        const { seen, callback } = recorder();
        await chain.forEach(callback);
        return seen;
      },
    },
  ),
  some: ending((chain) => chain.some((_: string, i: number) => i === 1)),
  every: ending((chain) => chain.every((_: string, i: number) => i < 1)),
  find: ending((chain) => chain.find((_: string, i: number) => i === 1)),
  // Native has no `first`: `find` of anything is the same stop.
  first: ending((chain) => chain.first(), {
    native: (chain) => chain.find(() => true),
  }),
  "next() and return()": ending(
    (chain) => [chain.next(), chain.return ? chain.return() : "no return()"],
    {
      async: async (chain) => [await chain.next(), await chain.return()],
      // The parallel flow has no `next()` or `return()` (#355 documents it).
      parallel: false,
    },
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
    {
      async: async (chain) => {
        const seen: string[] = [];
        for await (const value of chain) {
          seen.push(value);
          break;
        }
        return seen;
      },
    },
  ),
};

/** Zero, one or two steps: every chain the table makes. */
export const chains: string[][] = [
  [],
  ...Object.keys(steps).map((step) => [step]),
  ...Object.keys(steps).flatMap((first) =>
    Object.keys(steps).map((second) => [first, second]),
  ),
];

/** An error, by type and message. */
function describeError(error: unknown) {
  return error instanceof Error
    ? { error: `${error.constructor.name}: ${error.message}` }
    : { error: `thrown ${String(error)}` };
}

/** A value, or the error thrown instead. */
export function attempt(run: () => unknown) {
  try {
    return { value: run() as unknown };
  } catch (error) {
    return describeError(error);
  }
}

/** `attempt`, for a value that may be a `Promise`. */
export async function attemptAsync(run: () => unknown) {
  try {
    return { value: (await run()) as unknown };
  } catch (error) {
    return describeError(error);
  }
}

/** What each test compares: the run, then a second read of each. */
export const aspects = {
  run: "gives the same values, errors and calls on the source",
  chain: "gives the same on a second read of the chain",
  source: "gives the same on a second read of the pipeline it's built on",
};

export type IAspect = keyof typeof aspects;

/** What a run of a chain gave, for `aspects`. */
export interface IOutcome {
  run: { build: unknown; run: unknown; calls: ISourceLog };
  chain: { value?: unknown; error?: string } | undefined;
  source: { value?: unknown; error?: string } | undefined;
}

/** The name of a chain, for test titles. */
export function chainName(chainSteps: string[], endingName: string) {
  return ["from", ...chainSteps, endingName].join(" › ");
}

/** Lets what closes after a resolver settles finish closing. */
export const settled = () => new Promise((resolve) => setImmediate(resolve));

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
export function orderFree(outcome: IOutcome, hasReturn: boolean) {
  const { build, run, calls } = outcome.run;
  const result = run as { error?: string } | undefined;
  // A chain that couldn't be built didn't run.
  const settledWith =
    !result || result.error ? result : { value: "in the order items finish" };
  return {
    ...outcome,
    run: {
      build,
      run: settledWith,
      calls: {
        // Read ahead to its end, a source ends instead of being closed, and
        // arrays', Sets' and strings' iterators have nothing to close.
        leftOpen: hasReturn && !calls.returns && !calls.ended,
        closedTwice: calls.returns > 1,
        finally: calls.finally,
      },
    },
  };
}
