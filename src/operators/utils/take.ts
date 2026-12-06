import type { IYieldedParallelGenerator } from "../../generators/parallel/types.ts";

const emptyAsyncGenerator: AsyncGenerator<any> = (async function* () {})();
export function getEmptyAsyncGenerator<T>(): IYieldedParallelGenerator<T> {
  return emptyAsyncGenerator;
}
