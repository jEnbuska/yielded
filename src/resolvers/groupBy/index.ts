import type { IMaybeAsync, IYieldedFlow } from "../../flows/types.ts";
import type { IYieldedAsyncGenerator } from "../../flows/async/generatorTypes.ts";
import type { IYieldedSyncGenerator } from "../../flows/sync/generatorTypes.ts";
import type { ICallbackReturn } from "../../operators/types.ts";
import { type IParallelResolverSubConfig } from "../../flows/parallel/ParallelGeneratorResolver.ts";
import type { IResolverReturn } from "../types.ts";

export interface IYieldedGroupBy<T, TFlow extends IYieldedFlow> {
  /**
   * Groups items produced by the generator using a key derived from each item.
   *
   * Works like
   * {@link https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Object/groupBy Object.groupBy}:
   * each item is assigned to a group based on the value returned by
   * `keySelector`, which gets the item and its index. The result is a
   * null-prototype object (it doesn't inherit from `Object.prototype`) whose
   * keys are group identifiers and whose values are arrays of items belonging
   * to each group, so any string or symbol works as a key, `"toString"` and
   * `"__proto__"` included. In the parallel flow, the index and the order of
   * the items in each group follow the order in which the items resolve.
   *
   * When the optional `groups` array is provided, the returned object is
   * guaranteed to contain **at least** those group keys. Groups that are
   * listed but not produced by the input will be present with an empty array.
   *
   * Groups that are produced by `keySelector` but not listed in `groups`
   * may still appear in the result, but are typed as optional.
   *
   * @example
   * ```ts
   * Yielded.from([1,2,3,4,5])
   *  .groupBy(n => n % 2 ? 'odd' : 'even') satisfies Partial<Record<'odd' | 'even', number[]>>
   *    // {even: [2,4], odd: [1,3,5]}
   *  ```
   * ```ts
   * Yielded.from([1,2,3,4,5])
   *  .groupBy(
   *    n => n % 2 ? 'odd' : 'even',
   *    ['odd', 'other']
   *  ) satisfies Record<'odd' | 'even' | 'other', number[]> & Partial<Record<'even', number[]>>
   *    // {even: [2,4], odd: [1,3,5], other:[]}
   *    ```
   */
  groupBy<TKey extends PropertyKey, const TGroups extends PropertyKey>(
    keySelector: (next: T, index: number) => ICallbackReturn<TKey, TFlow>,
    groups: TGroups[] | readonly TGroups[],
  ): IResolverReturn<
    Record<TGroups, T[]> & Partial<Record<Exclude<TKey, TGroups>, T[]>>,
    TFlow
  >;
  groupBy<TKey extends PropertyKey>(
    keySelector: (next: T, index: number) => ICallbackReturn<TKey, TFlow>,
    groups?: undefined,
  ): IResolverReturn<Partial<Record<TKey, T[]>>, TFlow>;
}

/**
 * A null-prototype object, like `Object.groupBy` returns, so keys such as
 * `"toString"` or `"__proto__"` are plain own properties.
 */
function createInitialGroups(
  groups: undefined | PropertyKey[] = [],
): Partial<Record<PropertyKey, any>> {
  const record: Partial<Record<PropertyKey, any>> = Object.create(null);
  for (const key of groups) record[key] = [];
  return record;
}

export function groupBySync<T, TKey extends PropertyKey>(
  generator: IYieldedSyncGenerator<T>,
  keySelector: (next: T, index: number) => TKey,
  groups?: undefined,
): Partial<Record<TKey, T[]>>;
export function groupBySync<
  T,
  TKey extends PropertyKey,
  TGroups extends PropertyKey,
>(
  generator: IYieldedSyncGenerator<T>,
  keySelector: (next: T, index: number) => TKey,
  groups: TGroups[],
): Record<TGroups, T[]> & Partial<Record<Exclude<TKey, TGroups>, T[]>>;
export function groupBySync(
  generator: IYieldedSyncGenerator,
  keySelector: (next: unknown, index: number) => PropertyKey,
  groups: undefined | PropertyKey[],
): Partial<Record<PropertyKey, unknown[]>> {
  const record = createInitialGroups(groups);
  let index = 0;
  for (const next of generator) {
    const key = keySelector(next, index++);
    if (!(key in record)) record[key] = [];
    record[key].push(next);
  }
  return record;
}

export async function groupByAsync(
  generator: IYieldedAsyncGenerator,
  keySelector: (next: unknown, index: number) => IMaybeAsync<PropertyKey>,
  groups: PropertyKey[] = [],
): Promise<unknown> {
  const record = createInitialGroups(groups);
  let index = 0;
  for await (const next of generator) {
    const key = await keySelector(next, index++);
    if (!(key in record)) record[key] = [];
    record[key].push(next);
  }
  return record;
}

export function groupByParallel(
  keySelector: (next: unknown, index: number) => IMaybeAsync<PropertyKey>,
  groups: PropertyKey[] = [],
): IParallelResolverSubConfig<unknown, unknown> {
  const record = createInitialGroups(groups);
  let index = 0;
  return {
    name: "groupBy",
    async onNext(value) {
      const key = await keySelector(value, index++);
      if (!(key in record)) {
        record[key] = [];
      }
      record[key].push(value);
    },
    onDone(resolve) {
      resolve(record);
    },
  };
}
