import { Yielded } from "../src/index.ts";

/** A Promise of `value` that resolves after `ms` milliseconds. */
export const later = <T>(value: T, ms = 1) =>
  new Promise<T>((resolve) => setTimeout(resolve, ms, value));

/**
 * A pipeline over `source` and `operators`, however many there are. The
 * tests that run one case in both flows spread their operators, which the
 * typed overloads don't take, so this is untyped: `types.test.ts` has the
 * types.
 */
type IPipe = (source: readonly unknown[], ...operators: unknown[]) => any;
const pipeline = Yielded as unknown as (...args: unknown[]) => any;

/**
 * The two flows a pipeline can be in. `sync` reads the source as it is, and
 * `async` reads the same items as Promises, through `Yielded.await()`. A
 * test awaits the resolver's result in both: awaiting a plain value gives it.
 */
export const flows: { flow: "sync" | "async"; pipe: IPipe }[] = [
  {
    flow: "sync",
    pipe: (source, ...operators) => pipeline(source, ...operators),
  },
  {
    flow: "async",
    pipe: (source, ...operators) =>
      pipeline(
        source.map((item) => later(item)),
        Yielded.await(),
        ...operators,
      ),
  },
];

type ILog = { reads: number; closed: boolean };

/**
 * A sync source that counts its reads and tells when it's closed, over
 * `items` or, without them, over 1, 2, 3, … without end.
 */
export function tracked<T = number>(items?: Iterable<T>) {
  const log: ILog = { reads: 0, closed: false };
  const source = (function* () {
    try {
      if (items) {
        for (const item of items) {
          log.reads++;
          yield item;
        }
      } else while (true) yield ++log.reads as T;
    } finally {
      log.closed = true;
    }
  })();
  return { source, log };
}

/** The async counterpart of `tracked`. */
export function trackedAsync<T = number>(items?: Iterable<T>) {
  const log: ILog = { reads: 0, closed: false };
  const source = (async function* () {
    try {
      if (items) {
        for (const item of items) {
          log.reads++;
          yield item;
        }
      } else while (true) yield ++log.reads as T;
    } finally {
      log.closed = true;
    }
  })();
  return { source, log };
}
