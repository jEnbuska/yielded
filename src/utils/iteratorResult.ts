// What a generator of a pipeline said last: it is done, it wants an item
// (READ) or it holds one (WRITE).
import {
  unexpectedMessage,
  type IYieldedResult,
  type IYieldedRead,
  type IYieldedWrite,
} from "../runner/protocol.ts";

/** What an iterator answers once it is done. */
export function doneResult() {
  return { done: true, value: undefined } as const;
}

export function isDoneResult(
  result: IteratorResult<IYieldedResult<unknown>, void> | undefined,
) {
  return !!result?.done;
}

export function isWriteResult(
  result: IteratorResult<IYieldedResult<unknown>, void> | undefined,
): result is { value: IYieldedWrite } {
  if (!result || result.done) return false;
  return result.value?.type === "WRITE";
}

export function assertIsWriteResult(
  result: IteratorResult<IYieldedResult<unknown>, void> | undefined,
): asserts result is { value: IYieldedWrite } {
  if (isWriteResult(result)) return;
  throw new Error(
    `Expected result to be type: "WRITE" but was ${result ? (result?.done ? "Done" : result.value.type) : undefined} result instead`,
  );
}

export function isReadResult(
  result: IteratorResult<IYieldedResult<unknown>, void> | undefined,
): result is { value: IYieldedRead } {
  if (!result || result.done) return false;
  return result.value?.type === "READ";
}

export function asYieldedResult(
  result: IteratorResult<unknown>,
): IteratorResult<IYieldedResult<unknown>> {
  assertIsYieldedResult(result);
  return result;
}
function assertIsYieldedResult(
  result: IteratorResult<unknown>,
): asserts result is IteratorResult<IYieldedResult<unknown>> {
  if (isYieldedResult(result)) return;
  throw unexpectedMessage(result.value);
}
function isYieldedResult(result: IteratorResult<any>) {
  if (result.done) return true;
  if (!result.value) return false;
  switch (result.value.type) {
    case "READ":
      return true;
    case "WRITE":
      return "data" in result.value;
    default:
      return false;
  }
}
