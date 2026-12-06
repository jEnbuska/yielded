/**
 * A new `{ done: true, value: undefined }` on every call, as a native
 * generator's `return()` gives, so no two callers share one and changing one
 * changes no other (#364). Every done result `src/` makes comes from here.
 *
 * Its `value` is `undefined`, which fits both an `INoValue` and an
 * `undefined` return type.
 */
export function doneResult(): IteratorReturnResult<undefined> {
  return { done: true, value: undefined };
}
