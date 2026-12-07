import type { IYieldedSyncGenerator } from "../../flows/sync/types.ts";

/**
 * Makes a sync step of a generator function that reads its input with
 * `for...of`. The step's `return()` closes the input even before its first
 * read, as a native Iterator helper's does: a generator returned before it
 * starts never runs its body, so its `for...of` can't close the input then.
 * Once the step reads its input, the `for...of` closes it, and `return()`
 * leaves it alone (#408).
 *
 * The step gets the input as an iterable whose `[Symbol.iterator]()` says
 * that it started reading, so a read costs nothing more.
 */
export function closesInput<T, TArgs extends unknown[], TOut>(
  step: (input: Iterable<T>, ...args: TArgs) => Generator<TOut, void, void>,
): (
  input: IYieldedSyncGenerator<T>,
  ...args: TArgs
) => IYieldedSyncGenerator<TOut> {
  return (input, ...args) => {
    // The input, until the step reads it or `return()` closes it.
    let unread: IYieldedSyncGenerator<T> | undefined = input;
    const output = step(
      {
        [Symbol.iterator]() {
          unread = undefined;
          return input;
        },
      },
      ...args,
    );
    // Handed out through `Iterator.from`'s wrapper, the step has `next()` and
    // `return()` only, as a native helper has (#411).
    return Iterator.from({
      next: output.next.bind(output),
      return(value: void) {
        const result = output.return(value);
        const toClose = unread;
        unread = undefined;
        toClose?.return?.();
        return result;
      },
    }) as IYieldedSyncGenerator<TOut>;
  };
}
