import type { ICreateOperator } from "../src/index.ts";
import { Yielded } from "../src/index.ts";

/** A Promise of `value` that resolves after `ms` milliseconds. */
export const later = <T>(value: T, ms = 1) =>
  new Promise<T>((resolve) => setTimeout(resolve, ms, value));

/**
 * A pipeline over `source` and `operators`, however many there are. The
 * tests that run one case over both sources spread their operators, which the
 * typed overloads don't take, so this is untyped: `types.test.ts` has the
 * types.
 */
type IPipe = (source: readonly unknown[], ...operators: unknown[]) => any;
const pipeline = Yielded as unknown as (...args: unknown[]) => any;

/**
 * A setting for each runner (`src/runners/`), so that a test over `sources`
 * goes through every one of them. Only "unordered" may give the items in
 * another order than one item at a time does.
 */
const runners = [
  { runner: "one at a time", options: {}, ordered: true },
  {
    runner: "one-per-step",
    options: { concurrent: [3, "one-per-step"] },
    ordered: true,
  },
  { runner: "many-per-step", options: { concurrent: 3 }, ordered: true },
  {
    runner: "unordered",
    options: { concurrent: [3, "unordered"] },
    ordered: false,
  },
] as const;

/**
 * The two kinds of source a pipeline can read, each through every runner.
 * `sync` reads the items from an array, and `async` from an async iterable
 * that takes a while to give each.
 */
export const sources: {
  kind: "sync" | "async";
  runner: string;
  ordered: boolean;
  pipe: IPipe;
}[] = runners.flatMap(({ runner, options, ordered }) => [
  {
    kind: "sync",
    runner,
    ordered,
    pipe: (items, ...operators) => pipeline(items, ...operators, options),
  },
  {
    kind: "async",
    runner,
    ordered,
    pipe: (items, ...operators) =>
      pipeline(
        (async function* () {
          for (const item of items) yield await later(item);
        })(),
        ...operators,
        options,
      ),
  },
]);

/** The items as text, sorted: what two results have alike when only their order differs. */
export const inAnyOrder = (items: unknown[]) =>
  items.map((item) => JSON.stringify(item)).toSorted();

type ILog = { reads: number; closed: boolean };

/** 1, 2, 3 and so on up to `count`: `range(Infinity)` has no end. */
export function* range(count: number) {
  for (let n = 1; n <= count; n++) yield n;
}

/**
 * A sync source over `items` that counts its reads and tells when it's
 * closed: `tracked(range(Infinity))` is 1, 2, 3 and so on without end.
 */
export function tracked<T>(items: Iterable<T>) {
  const log: ILog = { reads: 0, closed: false };
  const source = (function* () {
    try {
      for (const item of items) {
        log.reads++;
        yield item;
      }
    } finally {
      log.closed = true;
    }
  })();
  return { source, log };
}

/** The async counterpart of `tracked`. */
export function trackedAsync<T>(items: Iterable<T>) {
  const log: ILog = { reads: 0, closed: false };
  const source = (async function* () {
    try {
      for (const item of items) {
        log.reads++;
        yield item;
      }
    } finally {
      log.closed = true;
    }
  })();
  return { source, log };
}

/** `operator`, with each message it gives the runner written to `trace`. */
export function traced<TIn, TOut>(
  trace: string[],
  name: string,
  operator: ICreateOperator<TIn, TOut>,
): ICreateOperator<TIn, TOut> {
  return () => {
    const { run, maxConcurrent } = operator();
    return {
      maxConcurrent,
      run: async function* () {
        const generator = run();
        let result = await generator.next();
        while (!result.done) {
          trace.push(`${name} ${result.value.type}`);
          result = await generator.next(yield result.value);
        }
        trace.push(`${name} DONE`);
      },
    };
  };
}

/**
 * One of the caller's own operators that holds every item, and gives them as
 * one array when the source ends, whatever order it runs in. Its copies hold
 * them together, and the last one to end gives them.
 */
export function gathered<T>(): ICreateOperator<T, T[]> {
  return function initGathered() {
    const held: T[] = [];
    let copies = 0;
    return {
      run: async function* runGathered() {
        copies++;
        try {
          while (true) held.push(yield { type: "READ" });
        } finally {
          if (--copies === 0 && held.length > 0) {
            yield { type: "WRITE", data: held };
          }
        }
      },
    };
  };
}

/**
 * One of the caller's own operators that gives each item on as it is, and
 * writes its `name` to `returned` when it is told to return. Its `finally`
 * block then takes as long as `closing()` does. It has one copy, whatever
 * the order.
 */
export function noting<T>(
  name: string,
  returned: string[],
  closing: () => Promise<unknown> = async () => undefined,
): ICreateOperator<T, T> {
  return function initNoting() {
    return {
      maxConcurrent: 1,
      run: async function* runNoting() {
        try {
          while (true) yield { type: "WRITE", data: yield { type: "READ" } };
        } finally {
          returned.push(name);
          await closing();
        }
      },
    };
  };
}
