// The tables the parity tests share (#396): the sources, the steps, and the
// chains they make. Each source logs what a chain does to it.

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
}

export function newLog(): ISourceLog {
  return { reads: 0, returns: 0, finally: false, ended: false };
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
