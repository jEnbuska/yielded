import type { IYieldedAsyncGenerator } from "../../src/generators/async/types.ts";
import { parallelToAwaited } from "../../src/generators/apply/awaited.ts";
import { ParallelGenerator } from "../../src/generators/parallel/ParallelGenerator.ts";
import type {
  IParallelGeneratorSubConfig,
  IYieldedParallelGenerator,
} from "../../src/generators/parallel/types.ts";
import type { IYieldedSignalHolder } from "../../src/generators/source.ts";

// The inputs of operator tests (tests/CLAUDE.md), one per flow. Each calls
// an operator the way its flow's class does (AsyncYielded, ParallelYielded),
// so when an operator's internal signature changes, only `apply` here
// changes, not every test.

/** What a test can check about the input it gave an operator. */
interface IInputLog {
  /** How many items the operator has read from the input. */
  readonly reads: number;
  /** Whether the input was closed: its generator's `finally` ran. */
  readonly closed: boolean;
}

/**
 * An async generator over `values` that counts what it yields and records
 * when it's closed.
 */
function logged<T>(values: Iterable<T>) {
  const log = { reads: 0, closed: false };
  async function* generate(): IYieldedAsyncGenerator<T> {
    try {
      for (const value of values) {
        log.reads++;
        yield value;
      }
    } finally {
      log.closed = true;
    }
  }
  return { log: log as IInputLog, generator: generate() };
}

/**
 * The input of an async operator (`<name>Async`): an async generator over
 * `values`.
 *
 * @example
 * ```ts
 * const input = asyncInput([1, 2, 3]);
 * await Array.fromAsync(input.apply(mapAsync, (n) => n * 2)); // [2, 4, 6]
 * input.log.closed; // true
 * ```
 */
export function asyncInput<T>(values: Iterable<T>) {
  const { log, generator } = logged(values);
  return {
    log,
    /**
     * Calls `operator` as AsyncYielded does: with the input first, then
     * `args`. It doesn't wrap the input to stop at the pipeline's signal, as
     * AsyncYielded does: that's tested once, in the pipeline layer.
     */
    apply<TOut, TArgs extends unknown[]>(
      operator: (
        input: IYieldedAsyncGenerator<T>,
        ...args: TArgs
      ) => AsyncIterable<TOut>,
      ...args: TArgs
    ): AsyncIterable<TOut> {
      return operator(generator, ...args);
    },
  };
}

/**
 * The input of a parallel operator, whose `<name>Parallel` makes a config
 * that ParallelGenerator runs: an async generator over `values`, read with
 * up to `parallel` items in flight, as `.parallel(n)` does.
 *
 * @example
 * ```ts
 * const input = parallelInput([1, 2, 3], { parallel: 2 });
 * await Array.fromAsync(input.apply(mapParallel, (n) => n * 2)); // [2, 4, 6], in the order they settle
 * ```
 */
export function parallelInput<T>(
  values: Iterable<T>,
  { parallel }: { parallel: number },
) {
  const { log, generator } = logged(values);
  // The pipeline ParallelGenerator reads its signal from. It has none yet:
  // the first operator test that needs one adds a `signal` option here.
  const pipeline: IYieldedSignalHolder = { signal: undefined };
  return {
    log,
    /**
     * Makes `operator`'s config with `args` and runs it as ParallelYielded
     * does, with `parallel` and the pipeline. The result is read the way a
     * resolver or a `for await` reads a parallel pipeline: up to `parallel`
     * items at once, each yielded as it settles.
     */
    apply<TOut, TArgs extends unknown[]>(
      operator: (...args: TArgs) => IParallelGeneratorSubConfig<T, TOut>,
      ...args: TArgs
    ): AsyncIterable<Awaited<TOut>> {
      const output: IYieldedParallelGenerator<TOut> = ParallelGenerator.create({
        generator,
        parallel,
        pipeline,
        ...operator(...args),
      });
      return parallelToAwaited(output, parallel);
    },
  };
}
