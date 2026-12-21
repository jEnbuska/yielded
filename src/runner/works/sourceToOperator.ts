import { ignoreError } from "../../utils/error.ts";
import { doneResult } from "../../utils/iteratorResult.ts";
import type { IYieldedOperator } from "../protocol.ts";
import { closeSource, readSource } from "../source.ts";

/**
 * The source as an operator that only writes: each `next()` reads one item.
 * Not a generator, which would close a source that failed, and couldn't
 * close one in the middle of a read.
 */
export function sourceToOperator(
  iterator: Iterator<unknown> | AsyncIterator<unknown>,
): IYieldedOperator<unknown> {
  const state = {
    openSource: iterator,
    isSourceOpen: true,
    isSourceReading: false,
  };
  let closing: Promise<unknown> | undefined;
  const source = {
    async next() {
      const item = await readSource(state);
      if (item.done) return doneResult();
      return { done: false, value: { type: "WRITE", data: item.value } };
    },
    // Once: whoever closes it a second time waits for the first.
    async return() {
      closing ??= Promise.resolve(closeSource(state));
      await closing;
      return doneResult();
    },
    async throw(error: unknown) {
      closing ??= Promise.resolve(closeSource(state));
      closing.catch(ignoreError);
      throw error;
    },
  };
  // All of an operator that a `PipelineWork` calls.
  return source as unknown as IYieldedOperator<unknown>;
}
