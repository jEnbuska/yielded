// What a generator of a pipeline said last: it is done, it wants an item
// (READ) or it holds one (WRITE).
import {
  unexpectedMessage,
  type IYieldedResult,
  type IYieldedRead,
  type IYieldedWrite,
} from "../protocol.ts";

export function isWriteResult(
  result: IteratorResult<IYieldedResult<unknown>, void> | undefined,
): result is { value: IYieldedWrite } {
  if (!result || result.done) return false;
  return result.value?.type === "WRITE";
}

export function asWriteResult(
  result: IteratorResult<IYieldedResult<unknown>, void> | undefined,
): { value: IYieldedWrite } {
  if (isWriteResult(result)) return result;
  const got = result && (result.done ? "Done" : result.value.type);
  throw new Error(
    `Expected result to be type: "WRITE" but was ${got} result instead`,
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
  if (isYieldedResult(result)) return result;
  throw new TypeError(unexpectedMessage(result.value));
}

function isYieldedResult(
  result: IteratorResult<any>,
): result is IteratorResult<IYieldedResult<unknown>> {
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
