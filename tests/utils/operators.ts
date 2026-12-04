import { parallelToAwaited } from "../../src/generators/apply/awaited.ts";
import { mapAsync, mapParallel } from "../../src/generators/apply/map.ts";
import type { IYieldedAsyncGenerator } from "../../src/generators/async/types.ts";
import { ParallelGenerator } from "../../src/generators/parallel/ParallelGenerator.ts";
import type { IParallelGeneratorSubConfig } from "../../src/generators/parallel/types.ts";
import type { IYieldedSignalHolder } from "../../src/generators/source.ts";
import type { IYieldedSyncGenerator } from "../../src/generators/sync/types.ts";
import {
  after,
  describeCases,
  type ICallback,
  type ICase,
  type IHook,
} from "./cases.ts";
import { defaultParallel, flowsOf, type IFlow } from "./flows.ts";
import { tracked, type IInputLog } from "./inputs.ts";

// The operator table (tests/CLAUDE.md): how each flow calls each operator.
// It's the only place operator tests meet internal signatures.

/** How the tests call one operator, and what the contract tests need to know. */
export interface IOperatorSpec<TArgs extends unknown[]> {
  /**
   * One per flow the operator has, each calling it as Yielded,
   * AsyncYielded and ParallelYielded do: the input first, then `args`, and
   * the pipeline where the class passes it. `parallel` gives the config
   * ParallelYielded runs. Left out where the flow doesn't have it.
   */
  sync?(
    input: IYieldedSyncGenerator<any>,
    pipeline: IYieldedSignalHolder,
    ...args: TArgs
  ): Iterable<unknown>;
  async?(
    input: IYieldedAsyncGenerator<any>,
    pipeline: IYieldedSignalHolder,
    ...args: TArgs
  ): AsyncIterable<unknown>;
  parallel?(
    pipeline: IYieldedSignalHolder,
    ...args: TArgs
  ): IParallelGeneratorSubConfig<any, unknown>;
  /**
   * A call over `input` (by default `[1, 2, 3]`) that yields at least one
   * item, and what it yields. The contract and wiring tests run it.
   */
  example: { input?: unknown[]; args: NoInfer<TArgs>; expected: unknown[] };
  /**
   * For an operator that takes a callback: arguments whose callback calls
   * `hook` with the item, then does what `example`'s does (see `after`).
   */
  callback?: (hook: IHook) => [...TArgs];
  /** The flows that await a Promise its callback returns. By default async and parallel. */
  awaits?: IFlow[];
  /** Whether it reads its whole input before it yields (`sorted`, `takeLast`). */
  buffers?: boolean;
  /** Whether the parallel flow runs its callback one call at a time. */
  oneAtATime?: boolean;
}

const operator = <TArgs extends unknown[]>(spec: IOperatorSpec<TArgs>) => spec;

export const operators = {
  map: operator({
    sync: (input, _, mapper: ICallback) => input.map(mapper),
    async: (input, _, mapper: ICallback) => mapAsync(input, mapper),
    parallel: (_, mapper: ICallback) => mapParallel(mapper),
    example: { args: [(n: number) => n * 2], expected: [2, 4, 6] },
    callback: (hook) => [(n: number) => after(hook(n), n * 2)],
  }),
} satisfies Record<string, IOperatorSpec<any>>;

export type IOperatorName = keyof typeof operators;

/** A step's output, read the same way in every flow. */
export interface IOutput {
  next(): Promise<IteratorResult<unknown>>;
  return(): Promise<unknown>;
  /** Reads the rest. The sync flow reads it synchronously. */
  toArray(): Promise<unknown[]>;
}

/**
 * Runs `spec` in `flow` over `values`, with an input that logs what's read
 * and whether it's closed. The parallel flow reads up to `parallel` items
 * at once, as a resolver does.
 */
export function runOperator<TArgs extends unknown[]>(
  flow: IFlow,
  spec: IOperatorSpec<TArgs>,
  values: unknown[],
  args: TArgs,
  {
    parallel = defaultParallel,
    throwOnRead,
  }: { parallel?: number; throwOnRead?: number } = {},
): { log: IInputLog; output: IOutput } {
  const input = tracked(values, { throwOnRead });
  const pipeline: IYieldedSignalHolder = { signal: undefined };
  if (flow === "sync") {
    const iterator = spec.sync!(input.sync(), pipeline, ...args)[
      Symbol.iterator
    ]();
    return {
      log: input.log,
      output: {
        next: async () => iterator.next(),
        return: async () => iterator.return?.(),
        toArray: async () => Array.from({ [Symbol.iterator]: () => iterator }),
      },
    };
  }
  const iterable =
    flow === "async"
      ? spec.async!(input.async(), pipeline, ...args)
      : parallelToAwaited(
          ParallelGenerator.create({
            generator: input.async(),
            parallel,
            pipeline,
            ...spec.parallel!(pipeline, ...args),
          }),
          parallel,
        );
  const iterator = iterable[Symbol.asyncIterator]();
  return {
    log: input.log,
    output: {
      next: () => iterator.next(),
      return: async () => iterator.return?.(),
      toArray: () =>
        Array.fromAsync({ [Symbol.asyncIterator]: () => iterator }),
    },
  };
}

/**
 * The operator's own cases (tests/CLAUDE.md), each run in every flow the
 * operator has, as `<name> › <flow> › <case>`.
 */
export function describeOperator<TName extends IOperatorName>(
  name: TName,
  cases: Record<string, ICase<(typeof operators)[TName]["example"]["args"]>>,
) {
  const spec: IOperatorSpec<any> = operators[name];
  describeCases(name, flowsOf(spec), cases, (flow, input, args) =>
    runOperator(flow, spec, input, args).output.toArray(),
  );
}
