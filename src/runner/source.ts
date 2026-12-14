// How Yielded reads its source and its `signal` option.
import { describe } from "../utils/describe.ts";
import { ignoreError } from "../utils/ignoreError.ts";
import { over, type IAsyncPulled, type ISyncPulled } from "./step.ts";

type IAnyIterator = Iterator<unknown> | AsyncIterator<unknown>;

function isObject(value: unknown): value is object {
  return (
    (typeof value === "object" && value !== null) || typeof value === "function"
  );
}

export function isIterable(value: unknown): value is Iterable<unknown> {
  return (
    value != null &&
    typeof (value as Iterable<unknown>)[Symbol.iterator] === "function"
  );
}

function isAsyncIterable(value: unknown): value is AsyncIterable<unknown> {
  return (
    value != null &&
    typeof (value as AsyncIterable<unknown>)[Symbol.asyncIterator] ===
      "function"
  );
}

export function isIterator(value: unknown): value is Iterator<unknown> {
  return (
    isObject(value) && typeof (value as Iterator<unknown>).next === "function"
  );
}

/**
 * A source with `[Symbol.iterator]` gives a sync pipeline even when it's
 * async iterable too. An async iterable or a Promise gives an async one.
 */
export function isAsyncSource(source: unknown): boolean {
  return (
    !isIterable(source) &&
    (isAsyncIterable(source) || source instanceof Promise)
  );
}

function openSync(source: unknown): Iterator<unknown> {
  if (isIterable(source)) return source[Symbol.iterator]();
  if (isIterator(source)) return source;
  throw new TypeError(
    `Yielded(source): source must be an iterable, an async iterable, an iterator or a Promise of one, but got ${describe(source)}`,
  );
}

/** A Promise's source is opened on the first read, once it has resolved. */
function openResolved(promise: Promise<unknown>): AsyncIterator<unknown> {
  let opened: Promise<IAnyIterator> | undefined;
  const open = () =>
    (opened ??= promise.then((resolved) =>
      isAsyncSource(resolved) ? openAsync(resolved) : openSync(resolved),
    ));
  return {
    async next() {
      return (await open()).next();
    },
    async return() {
      if (opened) await (await opened).return?.();
      return over;
    },
  };
}

function openAsync(source: unknown): AsyncIterator<unknown> {
  if (isAsyncIterable(source)) return source[Symbol.asyncIterator]();
  return openResolved(source as Promise<unknown>);
}

/**
 * The `signal` option: an `AbortSignal` as it is, and `undefined` as no
 * signal. Anything else throws a `TypeError` when `Yielded` is called.
 */
export function toAbortSignal(signal: unknown): AbortSignal | undefined {
  if (signal === undefined || signal instanceof AbortSignal) return signal;
  throw new TypeError(
    `Yielded(source, { signal }): signal must be an AbortSignal or undefined, but got ${describe(signal)}`,
  );
}

/** A sync source that closes and throws the signal's reason once it's aborted. */
function guardSync(
  source: Iterator<unknown>,
  signal: AbortSignal,
): Iterator<unknown> {
  return {
    next() {
      if (!signal.aborted) return source.next();
      source.return?.();
      throw signal.reason;
    },
    return: () => source.return?.() ?? over,
  };
}

/** The async counterpart of `guardSync`, so no step reads past an abort. */
function guardAsync(
  source: AsyncIterator<unknown>,
  signal: AbortSignal,
): AsyncIterator<unknown> {
  return {
    async next() {
      if (!signal.aborted) return source.next();
      await Promise.resolve(source.return?.()).catch(ignoreError);
      throw signal.reason;
    },
    return: async () => (await source.return?.()) ?? over,
  };
}

/**
 * A sync pipeline's input: the opened source, which the pipeline closes
 * unless the source has ended or thrown, and so is finished already.
 */
export function syncInput(
  source: unknown,
  signal: AbortSignal | undefined,
): ISyncPulled {
  const opened = openSync(source);
  const iterator = signal ? guardSync(opened, signal) : opened;
  let isOpen = true;
  return {
    next() {
      isOpen = false;
      const result = iterator.next();
      isOpen = !result.done;
      return result;
    },
    close() {
      if (!isOpen) return;
      isOpen = false;
      iterator.return?.();
    },
  };
}

/** The async counterpart of `syncInput`. */
export function asyncInput(
  source: unknown,
  signal: AbortSignal | undefined,
): IAsyncPulled {
  const opened = openAsync(source);
  const iterator = signal ? guardAsync(opened, signal) : opened;
  let isOpen = true;
  return {
    async next() {
      try {
        const result = await iterator.next();
        if (result.done) isOpen = false;
        return result;
      } catch (error) {
        isOpen = false;
        throw error;
      }
    },
    // It is closed even while a read is running: an abort doesn't wait.
    async close() {
      if (!isOpen) return;
      isOpen = false;
      await iterator.return?.();
    },
  };
}

/** A sync pipeline as the iterator its caller reads. */
export function syncOutput(pipeline: ISyncPulled): Iterator<unknown> {
  return {
    next: pipeline.next,
    return() {
      pipeline.close();
      return over;
    },
  };
}

/**
 * An async pipeline as its caller reads it: one `next()` at a time, however
 * they are called, and an abort rejects the read that is waiting right away,
 * without waiting for what is still running.
 */
export function asyncOutput(
  pipeline: IAsyncPulled,
  signal: AbortSignal | undefined,
): AsyncIterator<unknown> {
  let last: Promise<unknown> = Promise.resolve();
  let onAbort: (() => void) | undefined;
  const stopListening = () => {
    if (onAbort) signal?.removeEventListener("abort", onAbort);
  };
  const aborted =
    signal &&
    new Promise<never>((_resolve, reject) => {
      onAbort = () => reject(signal.reason);
      if (signal.aborted) return onAbort();
      signal.addEventListener("abort", onAbort, { once: true });
    });
  aborted?.catch(ignoreError);

  const read = async (): Promise<IteratorResult<unknown>> => {
    try {
      const reading = Promise.resolve(pipeline.next());
      const result = await (aborted
        ? Promise.race([reading, aborted])
        : reading);
      if (result.done) stopListening();
      return result;
    } catch (error) {
      stopListening();
      // After an abort the pipeline may still be running: close it, and let
      // whatever it does from here on fail silently.
      if (signal?.aborted) {
        Promise.resolve(pipeline.close()).catch(ignoreError);
      }
      throw error;
    }
  };
  return {
    next() {
      const result = last.then(read, read);
      last = result.catch(ignoreError);
      return result;
    },
    async return() {
      stopListening();
      await pipeline.close();
      return over;
    },
  };
}
