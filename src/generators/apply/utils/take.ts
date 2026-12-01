import type { IYieldedParallelGenerator } from "../../parallel/types.ts";

const emptyAsyncGenerator: AsyncGenerator<any> = (async function* () {})();
export function getEmptyAsyncGenerator<T>(): IYieldedParallelGenerator<T> {
  return emptyAsyncGenerator;
}
