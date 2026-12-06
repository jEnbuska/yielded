import type { IYieldedParallelGenerator } from "../../flows/parallel/generatorTypes.ts";

const emptyAsyncGenerator: AsyncGenerator<any> = (async function* () {})();
export function getEmptyAsyncGenerator<T>(): IYieldedParallelGenerator<T> {
  return emptyAsyncGenerator;
}
