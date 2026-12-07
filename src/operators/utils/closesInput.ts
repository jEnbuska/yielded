import type { IYieldedAsyncGenerator } from "../../flows/async/types.ts";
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
    const close = output.return.bind(output);
    return Object.assign(output, {
      return(value: void) {
        const result = close(value);
        const toClose = unread;
        unread = undefined;
        toClose?.return?.();
        return result;
      },
    });
  };
}

/**
 * {@link closesInput}, for an async step: a generator function that reads
 * its input with `for await`. Its `return()` closes the input before its
 * first read, and waits until the input is closed (#409).
 */
export function closesInputAsync<T, TArgs extends unknown[], TOut>(
  step: (
    input: AsyncIterable<T>,
    ...args: TArgs
  ) => AsyncGenerator<TOut, void, void>,
): (input: AsyncIterator<T>, ...args: TArgs) => IYieldedAsyncGenerator<TOut> {
  return (input, ...args) => {
    // The input, until the step reads it or `return()` closes it.
    let unread: AsyncIterator<T> | undefined = input;
    const output = step(
      {
        [Symbol.asyncIterator]() {
          unread = undefined;
          return input;
        },
      },
      ...args,
    );
    const close = output.return.bind(output);
    return Object.assign(output, {
      async return(value: void) {
        const result = await close(value);
        const toClose = unread;
        unread = undefined;
        await toClose?.return?.();
        return result;
      },
    });
  };
}
