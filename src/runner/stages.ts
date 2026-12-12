import { ignoreError } from "../utils/ignoreError.ts";
import {
  createStep,
  over,
  type IAnyOperator,
  type IOperatorState,
} from "./step.ts";

export type IAnyIterator = Iterator<unknown> | AsyncIterator<unknown>;

/** Runs a cleanup whose own error must not replace the one being thrown. */
function quietly(cleanup: () => unknown) {
  try {
    cleanup();
  } catch (error) {
    ignoreError(error);
  }
}

/** An operator in a sync pipeline. */
export function syncStage(
  source: Iterator<unknown>,
  operator: IAnyOperator,
  first: IOperatorState,
): Iterator<unknown> {
  const step = createStep(operator, first);
  let done = false;
  const close = () => {
    if (!done) {
      done = true;
      if (step.close()) source.return?.();
    }
    return over;
  };
  return {
    next() {
      // A source that throws is finished: only the operator is closed then.
      let reading = false;
      try {
        while (true) {
          if (done) return over;
          const action = step.read();
          if (action === "done") return close();
          if (action !== "read") return { done: false, value: action.value };
          reading = true;
          const result = source.next();
          reading = false;
          step.give(result);
        }
      } catch (error) {
        if (reading) {
          done = true;
          quietly(step.close);
        } else quietly(close);
        throw error;
      }
    },
    return: close,
  };
}

/** An operator in an async pipeline: one item at a time, in order. */
export function asyncStage(
  source: IAnyIterator,
  operator: IAnyOperator,
  first: IOperatorState,
): AsyncIterator<unknown> {
  const step = createStep(operator, first);
  let done = false;
  const close = async () => {
    if (!done) {
      done = true;
      if (step.close()) await source.return?.();
    }
    return over;
  };
  return {
    // Written by hand: an async generator would await every item it yields,
    // and only an output marked `awaited` is to be awaited.
    async next() {
      let reading = false;
      try {
        while (true) {
          if (done) return over;
          const action = step.read();
          if (action === "done") return await close();
          if (action !== "read") {
            const value = action.awaited ? await action.value : action.value;
            return { done: false, value };
          }
          reading = true;
          const result = await source.next();
          reading = false;
          step.give(result);
        }
      } catch (error) {
        if (reading) {
          done = true;
          quietly(step.close);
        } else await close().catch(ignoreError);
        throw error;
      }
    },
    return: close,
  };
}

type ISettled = {
  promise: Promise<ISettled>;
  value?: unknown;
  error?: unknown;
  failed: boolean;
};

/**
 * An operator inside `Yielded.parallel(count, …)` whose output is awaited: up
 * to `count` outputs are in flight at once, and each is given on as it
 * settles. The source is read one item at a time, up to `count` ahead.
 */
export function parallelStage(
  source: IAnyIterator,
  operator: IAnyOperator,
  first: IOperatorState,
  count: number,
): AsyncIterator<unknown> {
  const step = createStep(operator, first);
  const pending = new Set<Promise<ISettled>>();
  let reading: Promise<"read"> | undefined;
  let sourceFailed = false;
  let done = false;

  const track = (value: unknown) => {
    const promise: Promise<ISettled> = Promise.resolve(value).then(
      (resolved) => ({ promise, value: resolved, failed: false }),
      (error: unknown) => ({ promise, error, failed: true }),
    );
    pending.add(promise);
  };
  const startRead = () => {
    reading = new Promise<IteratorResult<unknown>>((resolve) =>
      resolve(source.next()),
    ).then(
      (result) => {
        reading = undefined;
        step.give(result);
        return "read";
      },
      (error: unknown) => {
        reading = undefined;
        sourceFailed = true;
        throw error;
      },
    );
  };
  const close = async () => {
    if (!done) {
      done = true;
      const closeSource = step.close();
      if (reading) await reading.catch(ignoreError);
      if (closeSource && !sourceFailed) await source.return?.();
    }
    return over;
  };

  return {
    async next() {
      try {
        while (true) {
          if (done) return over;
          if (!reading && pending.size < count) {
            const action = step.read();
            if (action === "read") startRead();
            else if (action !== "done") {
              if (!action.awaited) return { done: false, value: action.value };
              track(action.value);
              continue;
            }
          }
          // Nothing in flight and nothing being read: the operator is done.
          if (pending.size === 0 && !reading) return await close();
          const racing: Promise<ISettled | "read">[] = [...pending];
          if (reading) racing.push(reading);
          const settled = await Promise.race(racing);
          if (settled === "read") continue;
          pending.delete(settled.promise);
          if (settled.failed) throw settled.error;
          return { done: false, value: settled.value };
        }
      } catch (error) {
        await close().catch(ignoreError);
        throw error;
      }
    },
    return: close,
  };
}
