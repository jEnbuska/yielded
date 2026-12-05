import type { IYieldedAsyncGenerator } from "./async/types.ts";

// How a pipeline stops (src/STOPPING.md). Three different things:
// - stop(): no more data comes from upstream. A step and every step before
//   it return `done` from then on. It closes nothing.
// - return(): the iterator's own, which closes it.
// - the signal's abort: the run rejects with its reason, then stops the
//   pipeline and closes it (see AsyncResolversDisposableParent).

const done = { done: true, value: undefined } as const;

const ignore = () => {};

/** What a step is passed: the step before it, which `stop()` cuts off. */
export type IYieldedSource<TAsync extends boolean, T> = (TAsync extends true
  ? IYieldedAsyncGenerator<T>
  : IterableIterator<T, void, void>) & {
  readonly stopped: boolean;
  /** No more data from it or the steps before it: they return `done`. */
  stop(): void;
  /** The step before it, for `closeAll`. */
  readonly before?: IStep;
};

/** A step as `closeAll` and `stop()` see it. */
export type IStep = {
  stop?(): void;
  return?(): unknown;
  /** Closes it without waiting for work it's busy with; else `return()`. */
  close?(): Promise<unknown>;
  readonly before?: IStep;
};

/** Calls `return()` on `iterator`, without leaving a rejection unhandled. */
export function close(iterator: IteratorObject<any> | AsyncIterator<any>) {
  const result = iterator.return?.();
  // The pipeline is being closed because it settled or was aborted: an error
  // from a source's `finally` here has no caller left to reach.
  if (result instanceof Promise) result.catch(ignore);
}

/**
 * Closes `step` and every step before it, each with its own `return()`, a
 * microtask from now, when no sync generator of them can be running. A busy
 * step doesn't keep the idle steps before it open: each is returned
 * directly. Settles once the idle ones are closed, and rejects with an
 * error from closing them.
 */
export async function closeAll(step: IStep): Promise<void> {
  await undefined;
  const closing: unknown[] = [];
  for (
    let current: IStep | undefined = step;
    current;
    current = current.before
  ) {
    const each = current;
    try {
      closing.push(each.close ? each.close() : each.return?.());
    } catch (error) {
      closing.push(Promise.reject(error));
    }
  }
  await Promise.all(closing);
}

/**
 * `generator`, the step after `before`, as the step after it reads it. Once
 * it's stopped, `next()` returns `done` without calling `generator.next()`,
 * and a read under way then gives `done` when it ends. `return()` and
 * `throw()` are `generator`'s own.
 */
export function asyncStep<T>(
  generator: AsyncIterator<T, unknown, undefined>,
  before?: IStep,
): IYieldedSource<true, T> & IStep {
  let stopped = false;
  let ended = false;
  let reads = 0;
  const read = (result: IteratorResult<T, unknown>) => {
    reads--;
    if (result.done) ended = true;
    return stopped ? done : (result as IteratorResult<T, void>);
  };
  const fail = (error: unknown) => {
    reads--;
    ended = true;
    if (stopped) return done;
    throw error;
  };
  const step: IYieldedSource<true, T> & IStep = {
    before,
    get stopped() {
      return stopped;
    },
    next() {
      if (stopped) return Promise.resolve(done);
      reads++;
      return generator.next().then(read, fail);
    },
    stop() {
      if (stopped) return;
      stopped = true;
      before?.stop?.();
    },
    // A generator busy with a read closes once the read ends, without
    // anyone waiting for it; one that ended isn't closed again.
    close() {
      if (ended) return Promise.resolve();
      ended = true;
      const closed = Promise.resolve(generator.return?.());
      closed.catch(ignore);
      return reads ? Promise.resolve() : closed;
    },
    async return() {
      ended = true;
      await generator.return?.();
      return done;
    },
    async throw(error) {
      ended = true;
      if (!generator.throw) throw error;
      return (await generator.throw(error)) as IteratorResult<T, void>;
    },
    [Symbol.asyncIterator]() {
      return step;
    },
    async [Symbol.asyncDispose]() {
      step.stop();
      await closeAll(step);
    },
  };
  return step;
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
