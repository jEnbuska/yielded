import type { IYieldedAsyncGenerator } from "./async/types.ts";

// The async flow's iteration, in one place (src/STOPPING.md): every async
// step reads the step before it through `asyncStep`, and `stop()` stops a
// step and every step before it at once. `return()` and `throw()` stay the
// iterators' own.

const done = { done: true, value: undefined } as const;

const ignore = () => {};

/**
 * A stop by the signal's abort, on the step the run reads, carries its
 * reason, so the run's reads reject with it; any other stop, none.
 */
export type IAbort = { readonly reason: unknown } | undefined;

/** What a step needs of the step before it: stopping it. */
export interface IStoppable {
  stop(abort?: IAbort): Promise<unknown> | unknown;
}

/**
 * What a step is passed to read: the step before it, as an iterable with a
 * `stopped` flag and `stop()`, async or sync as `TAsync` says. Once it's
 * stopped, it returns `done` without calling its iterator's `next()`: a stop
 * by the abort rejects with its reason instead.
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
  stop(abort?: IAbort): TAsync extends true ? Promise<unknown> : void;
};

/** A step before another: stoppable, or an iterator from outside. */
type IBefore = Partial<IStoppable> & { return?(): unknown };

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof (value as PromiseLike<unknown> | undefined)?.then === "function"
  );
}

/** Calls `fn`, turning what it throws into a rejection. */
function settled(fn: () => unknown): Promise<unknown> {
  try {
    return Promise.resolve(fn());
  } catch (error) {
    return Promise.reject(error);
  }
}

/** Stops `step` if it can be stopped, and returns it otherwise. */
export function stop(step: IBefore): Promise<unknown> {
  return settled(() => (step.stop ? step.stop() : step.return?.()));
}

/**
 * `iterator`, the step after `before`, as the step after it reads it: the
 * async and parallel flows' one place for `next`, `return`, `throw` and
 * `stop`. `iterator` is async, or the sync steps that `parallel()` reads,
 * whose items it doesn't await.
 *
 * - `next()` reads one read at a time: a read asked for while another is
 *   under way waits for it, and checks whether it's stopped when it starts.
 *   So reads asked for at once, by a `parallel()` after it, never queue up
 *   inside an async generator, where no stop would reach them (#271).
 * - `stop()` takes effect at once: no read starts after it, and the read
 *   under way gives `done` right away, so the step waiting on it ends too. A
 *   stop by the abort rejects them with its reason instead. It stops
 *   `before` right away, so every step before this one is stopped too, then
 *   closes `iterator` with its own `return()`, once, and only if it hasn't
 *   ended. It settles once they're closed, but doesn't wait for an
 *   `iterator` that's busy with a read: that one closes once its read ends.
 *   A sync `iterator` stopped while its `next()` runs, from a callback in it
 *   that aborts, is closed once that `next()` returns.
 * - `return()` and `throw()` are `iterator`'s own.
 *
 * `within` is a step this one is part of, such as the step whose
 * `flatMap` callback returned `iterator`: once that one is stopped, so is
 * this one.
 */
export function asyncStep<T>(
  iterator:
    | AsyncIterator<T, unknown, undefined>
    | Iterator<T, unknown, undefined>,
  before?: IBefore,
  within?: { readonly stopped: boolean },
): IYieldedSource<true, T> {
  let stopped = false;
  let abort: IAbort;
  /** Whether `iterator` ended or threw: it's never closed then. */
  let ended = false;
  let closed: Promise<unknown> | undefined;
  /** The read under way, if there's one: `iterator` is busy. */
  let reading: PromiseWithResolvers<IteratorResult<T, void>> | undefined;
  /** Whether a sync `iterator`'s `next()` is running right now. */
  let running = false;
  /** Whether it was stopped while `running`: close it once that returns. */
  let closeAfterRead = false;
  /** Reads waiting for the one under way. */
  let waiting = 0;
  let previous: Promise<unknown> = Promise.resolve();
  const afterStop = (): Promise<IteratorResult<T, void>> =>
    abort ? Promise.reject(abort.reason) : Promise.resolve(done);
  const close = () => (ended ? undefined : settled(() => iterator.return?.()));
  const read = (): Promise<IteratorResult<T, void>> => {
    if (!stopped && within?.stopped) void step.stop();
    if (stopped) return afterStop();
    let result:
      | IteratorResult<T, unknown>
      | PromiseLike<IteratorResult<T, unknown>>;
    running = true;
    try {
      result = iterator.next();
    } catch (error) {
      ended = true;
      return stopped ? afterStop() : Promise.reject(error);
    } finally {
      running = false;
      if (closeAfterRead) {
        closeAfterRead = false;
        close()?.catch(ignore);
      }
    }
    if (!isPromiseLike(result)) {
      // A sync read: it's over already, so there's nothing to wait for.
      if (result.done) ended = true;
      return stopped
        ? afterStop()
        : Promise.resolve(result as IteratorResult<T, void>);
    }
    if (stopped) {
      Promise.resolve(result).then(ignore, () => {
        ended = true;
      });
      return afterStop();
    }
    const current = Promise.withResolvers<IteratorResult<T, void>>();
    reading = current;
    Promise.resolve(result).then(
      (value) => {
        if (value.done) ended = true;
        if (reading !== current) return;
        reading = undefined;
        current.resolve(value as IteratorResult<T, void>);
      },
      (error: unknown) => {
        ended = true;
        if (reading !== current) return;
        reading = undefined;
        current.reject(error);
      },
    );
    return current.promise;
  };
  const step: IYieldedSource<true, T> = {
    get stopped() {
      return stopped;
    },
    next() {
      if (stopped) return afterStop();
      if (!reading && !waiting) {
        const next = read();
        previous = next.catch(ignore);
        return next;
      }
      waiting++;
      const next = previous.then(() => {
        waiting--;
        return read();
      });
      previous = next.catch(ignore);
      return next;
    },
    stop(reason?: IAbort) {
      if (!stopped) {
        stopped = true;
        abort = reason;
        const busy = reading;
        reading = undefined;
        if (busy && abort) busy.reject(abort.reason);
        else busy?.resolve(done);
        if (running) closeAfterRead = true;
        closed = Promise.all([
          // The steps before stop plainly: only the run reads this step, and
          // only its reads reject with the abort's reason.
          before && stop(before),
          running ? undefined : busy ? void close()?.catch(ignore) : close(),
        ]);
      }
      return closed!;
    },
    async return(value?: unknown) {
      ended = true;
      const result = await iterator.return?.(value);
      return (result ?? done) as IteratorReturnResult<void>;
    },
    async throw(error?: unknown) {
      if (!iterator.throw) {
        await step.return();
        throw error;
      }
      ended = true;
      return (await iterator.throw(error)) as IteratorResult<T, void>;
    },
    [Symbol.asyncIterator]() {
      return step;
    },
    async [Symbol.asyncDispose]() {
      await step.stop();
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
