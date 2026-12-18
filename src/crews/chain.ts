// A chain: the crews of a pipeline's parts, one after another. Each takes
// what the one before it gives, and the first takes the source's items.
import { startCrew, type ICrew, type ICrewOptions } from "./crew.ts";
import type { IPart } from "./parts.ts";

/**
 * Starts a crew for each part, and is one crew to the pipeline.
 *
 * - The furthest down goes on first, as in a crew: the last crew that can do
 *   something does it, and an item moves to a crew before the one before it
 *   goes on.
 * - They pull, as operators do: a crew keeps the item it gave until the next
 *   crew wants another, so with one item at a time nothing is begun before
 *   it's asked for.
 * - A crew that has enough closes those before it, and the source.
 * - An error goes out after the items that were ahead of it.
 */
export function createChain(
  parts: IPart[],
  { onReady, onEnough }: Pick<ICrewOptions, "onReady" | "onEnough">,
): ICrew {
  /** The first crew that is still needed. */
  let open = 0;
  /** An error from crew `at`, until the crews after it have nothing left. */
  let failure: { error: unknown; at: number } | undefined;

  const enoughAt = (index: number) => {
    for (const crew of crews.slice(open, index).reverse()) crew.close();
    open = Math.max(open, index);
    // Nobody gets to an error of a crew that isn't needed.
    if (failure && failure.at < open) failure = undefined;
    return onEnough?.();
  };
  // One that checks something in its generator throws here.
  const crews = parts.map((part, index) =>
    startCrew({ ...part, onReady, onEnough: () => enoughAt(index) }),
  );
  const last = crews.at(-1)!;
  /** Whether the next crew has the item a crew gives, which it still keeps. */
  const isGiven = crews.map(() => false);

  /** Nothing new is begun: only what is after crew `at` goes on. */
  const failAt = (at: number, error: unknown) => {
    failure = { error, at };
    for (const crew of crews.slice(open, at).reverse()) crew.fail(error);
  };

  /** What crew `index` can get from the one before it, if anything. */
  const passTo = (index: number): (() => void) | undefined => {
    const crew = crews[index]!;
    const end = () => crew.give({ done: true, value: undefined });
    // The crews before `open` were closed, which is the end for this one. It
    // stays: each of the crew's runners that asks gets it.
    if (index <= open) return crew.wantsItem() ? end : undefined;
    // The crew before it failed: it only goes on with what it has.
    if (failure?.at === index - 1) return undefined;
    const before = crews[index - 1]!;
    const output = isGiven[index - 1] ? undefined : before.output();
    if (output && "error" in output) {
      return () => failAt(index - 1, output.error);
    }
    if (!crew.wantsItem()) return undefined;
    if (isGiven[index - 1]) {
      return () => {
        isGiven[index - 1] = false;
        before.take();
      };
    }
    if (output) {
      return () => {
        isGiven[index - 1] = true;
        crew.give({ done: false, value: output.data });
      };
    }
    if (before.isDone()) return end;
    return undefined;
  };

  return {
    nextTurn() {
      const from = failure ? failure.at + 1 : open;
      for (let at = crews.length - 1; at >= from; at--) {
        const turn = crews[at]!.nextTurn();
        if (turn) return { at, take: turn.take };
        const pass = at > 0 ? passTo(at) : undefined;
        if (pass) return { at, take: pass };
      }
      return undefined;
    },
    wantsItem: () => open === 0 && !failure && crews[0]!.wantsItem(),
    give: (input) => crews[0]!.give(input),
    output() {
      const output = last.output();
      if (output || !failure) return output;
      const after = crews.slice(failure.at + 1);
      const isOut = after.every((crew) => crew.isIdle() && !crew.output());
      return isOut ? { error: failure.error } : undefined;
    },
    take: () => last.take(),
    isIdle: () => crews.slice(open).every((crew) => crew.isIdle()),
    isDone: () => last.isDone(),
    close() {
      for (const crew of crews.slice(open).reverse()) crew.close();
    },
    fail(error) {
      for (const crew of crews.slice(open).reverse()) crew.fail(error);
    },
  };
}
