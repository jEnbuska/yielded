/** What a test can check about an input it gave to a step or a pipeline. */
export interface IInputLog {
  /** How many items were read from it. */
  readonly reads: number;
  /**
   * Whether it was closed: its `return()` was called, or its generator's
   * `finally` ran. A generator returned before it starts doesn't run its
   * `finally`, so the call is what shows that it was closed then.
   */
  readonly closed: boolean;
}

/**
 * An input over `values` that logs what's read from it and whether it's
 * closed, as a sync or an async generator. Each of `sync()` and `async()`
 * makes a new generator that shares the one log.
 *
 * @param options.throwOnRead The read, counting from 1, that throws
 * `options.error` instead of giving an item.
 * @param options.error What that read throws, `undefined` included: by
 * default, when it's left out, `Error("input")`.
 * @example
 * ```ts
 * const input = tracked([1, 2, 3]);
 * Yielded.from(input.sync()).take(1).toArray(); // [1]
 * input.log; // { reads: 1, closed: true }
 * ```
 */
export function tracked<T>(
  values: Iterable<T>,
  options: { throwOnRead?: number; error?: unknown } = {},
) {
  const { throwOnRead } = options;
  // Not a default value, which an `error` of `undefined` would get.
  const error = "error" in options ? options.error : new Error("input");
  const log = { reads: 0, closed: false };
  function* read(): Generator<T, void, undefined> {
    try {
      for (const value of values) {
        if (++log.reads === throwOnRead) throw error;
        yield value;
      }
      if (log.reads + 1 === throwOnRead) {
        log.reads++;
        throw error;
      }
    } finally {
      log.closed = true;
    }
  }
  async function* readAsync(): AsyncGenerator<T, void, undefined> {
    yield* read();
  }
  function logReturn<TGenerator extends { return(value: void): unknown }>(
    generator: TGenerator,
  ): TGenerator {
    const close = generator.return.bind(generator);
    return Object.assign(generator, {
      return(value: void) {
        log.closed = true;
        return close(value);
      },
    });
  }
  const sync = () => logReturn(read());
  const async = () => logReturn(readAsync());
  return { log: log as IInputLog, sync, async };
}
