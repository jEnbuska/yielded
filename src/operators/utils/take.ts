import type { IYieldedParallelGenerator } from "../../flows/parallel/types.ts";

const emptyAsyncGenerator: AsyncGenerator<any> = (async function* () {})();
export function getEmptyAsyncGenerator<T>(): IYieldedParallelGenerator<T> {
  return emptyAsyncGenerator;
}
