import type { IYieldedAsyncGenerator } from "./async/types.ts";
import type { IYieldedSignalHolder } from "./source.ts";

// How a pipeline stops (src/STOPPING.md): every step reads the step before
// it, and `stop()` stops a step and every step before it, at once. It's the
// library's own: `return()` stays the iterators' own.

const done = { done: true, value: undefined } as const;

const ignore = () => {};

/** What a step needs of the step before it: stopping it. */
export interface IStoppable {
  stop(): Promise<unknown> | unknown;
}

/**
 * What a step is passed to read: the step before it, as an iterable with
 * `stop()`, async or sync as `TAsync` says. Once it's stopped, it returns
 * `done` without calling its iterator's `next()`, and a read under way when
 * it's stopped gives `done`. Its `return()` is its iterator's own.
 */
export type IYieldedSource<TAsync extends boolean, T> = (TAsync extends true
  ? IYieldedAsyncGenerator<T>
  : IterableIterator<T, void, void>) & {
  /** Whether it has been stopped. */
  readonly stopped: boolean;
  /**
   * Stops it and every step before it, at once, then closes their
   * iterators: see `asyncStep`.
   */
  stop(): TAsync extends true ? Promise<unknown> : void;
};

/** Calls `fn`, turning what it throws into a rejection. */
function settled(fn: () => unknown): Promise<unknown> {
  try {
    return Promise.resolve(fn());
  } catch (error) {
    return Promise.reject(error);
  }
}

/** A step before another: stoppable, or an iterator from outside. */
type IBefore = Partial<IStoppable> & { return?(): unknown };

/** Stops `step` if it can be stopped, and returns it otherwise. */
export function stop(step: IBefore) {
  return settled(() => (step.stop ? step.stop() : step.return?.()));
}

/**
 * Whether a step of `pipeline` can be stopped while a read of it is under
 * way. Only an abort or a `parallel()` that reads ahead does that: a
 * pipeline with neither is stopped between reads, so its steps are read
 * directly, with nothing to check per item.
 */
export function canStopMidRead(pipeline: IYieldedSignalHolder | undefined) {
  return Boolean(pipeline?.signal || pipeline?.readsAhead);
}

/**
 * `generator`, the step after `before`, as the step after it reads it.
 *
 * `stop()` takes effect at once: it stops `before` right away, so every step
 * before this one is stopped too, without waiting for a read under way. Then
 * it closes `generator` with its own `return()`. It settles once `generator`
 * and the steps before it are closed, but doesn't wait for a `generator`
 * that's busy with a read: that one closes once its read ends.
 *
 * `return()` is `generator`'s own.
 */
export function asyncStep<T>(
  generator: IYieldedAsyncGenerator<T>,
  before: IBefore | undefined,
  pipeline: IYieldedSignalHolder | undefined,
): IYieldedSource<true, T> {
  let stopped = false;
  let reads = 0;
  let closed: Promise<unknown> | undefined;
  const read = (result: IteratorResult<T, void>) => {
    reads--;
    return stopped ? done : result;
  };
  const fail = (error: unknown) => {
    reads--;
    if (stopped) return done;
    throw error;
  };
  const step: IYieldedSource<true, T> = {
    get stopped() {
      return stopped;
    },
    next() {
      if (stopped) return Promise.resolve(done);
      reads++;
      return generator.next().then(read, fail);
    },
    stop() {
      stopped = true;
      closed ??= Promise.all([
        before && stop(before),
        reads ? void stop(generator).catch(ignore) : stop(generator),
      ]);
      return closed;
    },
    return: (value) => generator.return(value),
    throw: (error) => generator.throw(error),
    [Symbol.asyncIterator]() {
      return canStopMidRead(pipeline) ? step : generator;
    },
    async [Symbol.asyncDispose]() {
      await step.stop();
    },
  };
  return step;
}

/**
 * The sync steps from `source` to `generator`, as an `awaited()` or a
 * `parallel()` after them reads them: `stop()` stops them and `source` at
 * once.
 *
 * A sync callback in them can abort the signal, and so stop them, while
 * they run: then `source` stops at once, so they read nothing more from it,
 * and they and `source` are closed once the read under way ends. `return()`
 * is theirs, as for any iterator.
 */
export function syncStep<T>(
  generator: Iterator<T, unknown, void>,
  source: { stop(): void; return(): unknown },
): IYieldedSource<false, T> {
  let stopped = false;
  let reading = false;
  const close = () => {
    try {
      generator.return?.();
    } finally {
      source.return();
    }
  };
  const step: IYieldedSource<false, T> = {
    next() {
      if (stopped) return done;
      reading = true;
      try {
        const result = generator.next() as IteratorResult<T, void>;
        return stopped ? done : result;
      } finally {
        reading = false;
        if (stopped) close();
      }
    },
    get stopped() {
      return stopped;
    },
    stop() {
      if (stopped) return;
      stopped = true;
      source.stop();
      if (!reading) close();
    },
    return() {
      generator.return?.();
      return done;
    },
    [Symbol.iterator]() {
      return step;
    },
  };
  return step;
}

/**
 * `iterable`, read while `isOpen()` holds: it's checked before each read,
 * and once it doesn't hold, `iterable` is closed, even when nothing was read
 * from it, and the iteration ends. For what a step reads besides its input,
 * such as `flatMap`'s inner iterables. A sync iterable stays sync, so a
 * `for await` over it still awaits its items.
 */
export function whileOpen<T>(
  iterable: AsyncIterable<T> | Iterable<T>,
  isOpen: () => boolean,
): AsyncIterable<T> | Iterable<T> {
  if (Symbol.asyncIterator in iterable) {
    return {
      [Symbol.asyncIterator]() {
        const iterator = iterable[Symbol.asyncIterator]();
        return {
          next: () =>
            isOpen()
              ? iterator.next()
              : Promise.resolve(iterator.return?.()).then(() => done),
          return: async () => (await iterator.return?.()) ?? done,
        };
      },
    };
  }
  return {
    [Symbol.iterator]() {
      const iterator = iterable[Symbol.iterator]();
      return {
        next() {
          if (isOpen()) return iterator.next();
          iterator.return?.();
          return done;
        },
        return: () => iterator.return?.() ?? done,
      };
    },
  };
}

/**
 * `fn`, with its calls made one at a time: each starts once the one before
 * it has settled, in the order they were made. Once a call fails, the calls
 * after it reject with its error without calling `fn` (#270).
 */
export function oneAtATime<TArgs extends unknown[], TReturn>(
  fn: (...args: TArgs) => Promise<TReturn>,
): (...args: TArgs) => Promise<TReturn> {
  let previous: Promise<unknown> = Promise.resolve();
  return (...args) => {
    const call = previous.then(() => fn(...args));
    previous = call;
    return call;
  };
}
