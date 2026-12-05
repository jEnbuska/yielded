import type { IYieldedAsyncGenerator } from "./async/types.ts";
import type { IYieldedSignalHolder } from "./source.ts";

// How a pipeline stops (src/STOPPING.md): every step reads the step before
// it, and returning a step returns it and every step before it, at once.

const done = { done: true, value: undefined } as const;

const ignore = () => {};

/** What a step needs of the step before it: returning it. */
export interface IReturnable {
  return(): unknown;
}

/**
 * An async step as the step after it reads it. Once it's returned, no read
 * of it starts, and a read under way when it's returned gives `done`.
 */
export type IStep<T> = IYieldedAsyncGenerator<T> & {
  /** Whether it has been returned. */
  readonly returned: boolean;
};

/** Calls `fn`, turning what it throws into a rejection. */
function settled(fn: () => unknown): Promise<unknown> {
  try {
    return Promise.resolve(fn());
  } catch (error) {
    return Promise.reject(error);
  }
}

/**
 * Whether a step of `pipeline` can be returned while a read of it is under
 * way. Only an abort or a `parallel()` that reads ahead does that: a
 * pipeline with neither is returned between reads, so its steps are read
 * directly, with nothing to check per item.
 */
export function canReturnMidRead(pipeline: IYieldedSignalHolder | undefined) {
  return Boolean(pipeline?.signal || pipeline?.readsAhead);
}

/**
 * `generator`, the step after `before`, as the step after it reads it.
 *
 * `return()` takes effect at once: it returns `before` right away, so every
 * step before this one is returned too, without waiting for a read under
 * way, then returns `generator`. It settles once `generator` and the steps
 * before it are closed, but doesn't wait for a `generator` that's busy with
 * a read: that one closes once its read ends.
 */
export function asyncStep<T>(
  generator: IYieldedAsyncGenerator<T>,
  before: IReturnable | undefined,
  pipeline: IYieldedSignalHolder | undefined,
): IStep<T> {
  let returned = false;
  let reads = 0;
  let closed: Promise<typeof done> | undefined;
  const read = (result: IteratorResult<T, void>) => {
    reads--;
    return returned ? done : result;
  };
  const fail = (error: unknown) => {
    reads--;
    if (returned) return done;
    throw error;
  };
  const step: IStep<T> = {
    get returned() {
      return returned;
    },
    next() {
      if (returned) return Promise.resolve(done);
      reads++;
      return generator.next().then(read, fail);
    },
    return() {
      returned = true;
      closed ??= Promise.all([
        settled(() => before?.return()),
        reads ? void generator.return().catch(ignore) : generator.return(),
      ]).then(() => done);
      return closed;
    },
    throw(error) {
      return generator.throw(error);
    },
    [Symbol.asyncIterator]() {
      return canReturnMidRead(pipeline) ? step : generator;
    },
    async [Symbol.asyncDispose]() {
      await step.return();
    },
  };
  return step;
}

/** A sync pipeline's last step, as `awaited()` or `parallel()` reads it. */
export type ISyncStep<T> = IterableIterator<T, void, void> & {
  return(): IteratorReturnResult<void>;
};

/**
 * The sync steps from `source` to `generator`, as an `awaited()` or a
 * `parallel()` after them reads them: `syncStep`'s `return()` returns them
 * and `source` at once.
 *
 * A sync callback in them can abort the signal, and so return them, while
 * they run: then `source` stops at once, so they read nothing more from it,
 * and they and `source` are closed once the read under way ends.
 */
export function syncStep<T>(
  generator: Iterator<T, unknown, void>,
  source: IReturnable & { stop(): void },
): ISyncStep<T> {
  let returned = false;
  let reading = false;
  const close = () => {
    try {
      generator.return?.();
    } finally {
      source.return();
    }
  };
  const step: ISyncStep<T> = {
    next() {
      if (returned) return done;
      reading = true;
      try {
        const result = generator.next() as IteratorResult<T, void>;
        return returned ? done : result;
      } finally {
        reading = false;
        if (returned) close();
      }
    },
    return() {
      if (returned) return done;
      returned = true;
      source.stop();
      if (!reading) close();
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
