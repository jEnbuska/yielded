// How one operator pulls in an async pipeline: one item at a time, or
// several inside `Yielded.parallel(count, …)`. A sync pipeline needs neither:
// `runner/pipeline.ts` reads its operators itself.
import { ignoreError } from "../utils/ignoreError.ts";
import { over, type IAsyncPulled, type IResult, type IStep } from "./step.ts";

/** An operator in an async pipeline: one item at a time, in order. */
export function asyncStage(step: IStep, before: IAsyncPulled): IAsyncPulled {
  return {
    // Written by hand: an async generator would await every item it yields,
    // and only an output marked `awaited` is to be awaited.
    async next() {
      while (true) {
        const action = step.read();
        if (action === "done") {
          if (step.close()) await before.close();
          return over;
        }
        if (action !== "read") {
          const value = action.awaited ? await action.value : action.value;
          return { done: false, value };
        }
        step.give(await before.next());
      }
    },
    close: step.close,
  };
}

type ISettled = {
  promise: Promise<ISettled>;
  value?: unknown;
  error?: unknown;
  failed: boolean;
};

/**
 * An awaited operator inside `Yielded.parallel(count, …)`: up to `count` of
 * its outputs are in flight at once, and each is given on as it settles. It
 * pulls one item at a time, up to `count` ahead.
 */
export function parallelStage(
  step: IStep,
  before: IAsyncPulled,
  count: number,
): IAsyncPulled {
  const pending = new Set<Promise<ISettled>>();
  let pulling: Promise<"pulled"> | undefined;
  let failure: { error: unknown } | undefined;

  const track = (value: unknown) => {
    const promise: Promise<ISettled> = Promise.resolve(value).then(
      (resolved) => ({ promise, value: resolved, failed: false }),
      (error: unknown) => ({ promise, error, failed: true }),
    );
    pending.add(promise);
  };
  // Never rejects: an error is kept for the next read, so it isn't left
  // unhandled when nothing is waiting for this pull.
  const startPull = () => {
    pulling = new Promise<IResult>((resolve) => resolve(before.next()))
      .then(step.give)
      .catch((error: unknown) => {
        failure = { error };
      })
      .then(() => {
        pulling = undefined;
        return "pulled" as const;
      });
  };

  return {
    async next() {
      while (true) {
        if (failure) {
          const { error } = failure;
          failure = undefined;
          throw error;
        }
        if (!pulling && pending.size < count) {
          const action = step.read();
          if (action === "read") startPull();
          else if (action !== "done") {
            if (!action.awaited) return { done: false, value: action.value };
            track(action.value);
            continue;
          }
        }
        // Nothing in flight and nothing being pulled: the operator is done.
        if (pending.size === 0 && !pulling) {
          if (step.close()) await before.close();
          return over;
        }
        const racing: Promise<ISettled | "pulled">[] = [...pending];
        if (pulling) racing.push(pulling);
        const settled = await Promise.race(racing);
        if (settled === "pulled") continue;
        pending.delete(settled.promise);
        if (settled.failed) throw settled.error;
        return { done: false, value: settled.value };
      }
    },
    /** Waits for the pull in flight, so what it pulls from can be closed. */
    async close() {
      step.close();
      pending.clear();
      await pulling?.catch(ignoreError);
    },
  };
}
