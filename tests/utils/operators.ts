import { parallelToAwaited } from "../../src/operators/awaited/index.ts";
import { mapAsync, mapParallel } from "../../src/operators/map/index.ts";
import {
  filterAsync,
  filterParallel,
} from "../../src/operators/filter/index.ts";
import { dropAsync, dropParallel } from "../../src/operators/drop/index.ts";
import { takeAsync, takeParallel } from "../../src/operators/take/index.ts";
import {
  flatMapAsync,
  flatMapParallel,
} from "../../src/operators/flatMap/index.ts";
import {
  tapSync,
  tapAsync,
  tapParallel,
} from "../../src/operators/tap/index.ts";
import {
  takeWhileSync,
  takeWhileAsync,
} from "../../src/operators/takeWhile/index.ts";
import { batchSync, batchAsync } from "../../src/operators/batch/index.ts";
import {
  dropLastSync,
  dropLastAsync,
  dropLastParallel,
} from "../../src/operators/dropLast/index.ts";
import {
  mapPairwiseSync,
  mapPairwiseAsync,
  mapPairwiseParallel,
} from "../../src/operators/mapPairwise/index.ts";
import {
  flatSync,
  flatAsync,
  flatParallel,
} from "../../src/operators/flat/index.ts";
import { untilAbortedAsync } from "../../src/operators/utils/untilAbortedAsync.ts";
import type { IYieldedAsyncGenerator } from "../../src/flows/async/types.ts";
import { ParallelGenerator } from "../../src/flows/parallel/ParallelGenerator.ts";
import {
  PipelineController,
  type IPipelineSignal,
} from "../../src/pipeline/PipelineSignal.ts";
import type { IYieldedSyncGenerator } from "../../src/flows/sync/types.ts";
import {
  after,
  describeCases,
  type ICallback,
  type ICase,
  type IHook,
} from "./cases.ts";
import { defaultParallel, flowsOf, type IFlow } from "./flows.ts";
import { tracked, type IInputLog } from "./inputs.ts";
import type { IParallelGeneratorSubConfig } from "../../src/flows/parallel/ParallelGenerator.ts";

// The operator table (tests/CLAUDE.md): how each flow calls each operator.
// It's the only place operator tests meet internal signatures.

/** How the tests call one operator, and what the contract tests need to know. */
export interface IOperatorSpec<TArgs extends unknown[]> {
  /**
   * One per flow the operator has, each calling it as Yielded,
   * AsyncYielded and ParallelYielded do: the input first, then the
   * pipeline's signal where the class passes it, then `args`. `parallel`
   * gives the config ParallelYielded runs. Left out where the flow doesn't
   * have it.
   */
  sync?(
    input: IYieldedSyncGenerator<any>,
    signal: IPipelineSignal,
    ...args: TArgs
  ): Iterable<unknown>;
  async?(
    input: IYieldedAsyncGenerator<any>,
    signal: IPipelineSignal,
    ...args: TArgs
  ): AsyncIterable<unknown>;
  parallel?(
    signal: IPipelineSignal,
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
  filter: operator({
    sync: (input, _, c: ICallback) => input.filter(c),
    async: (input, signal, c: ICallback) =>
      filterAsync(untilAbortedAsync(input, signal), c),
    parallel: (_, c: ICallback) => filterParallel(c),
    example: { args: [(n: number) => n !== 2], expected: [1, 3] },
    callback: (hook) => [(n: number) => after(hook(n), n !== 2)],
  }),
  flatMap: operator({
    sync: (input, _, c: ICallback) => input.flatMap(c),
    async: (input, signal, c: ICallback) => flatMapAsync(input, signal, c),
    parallel: (signal, c: ICallback) => flatMapParallel(signal, c),
    example: { args: [(n: number) => [n, n]], expected: [1, 1, 2, 2, 3, 3] },
    callback: (hook) => [(n: number) => after(hook(n), [n, n])],
  }),
  drop: operator({
    sync: (input, _, n: number) => input.drop(n),
    async: (input, _, n: number) => dropAsync(input, n),
    parallel: (_, n: number) => dropParallel(n),
    example: { args: [1], expected: [2, 3] },
  }),
  take: operator({
    sync: (input, _, n: number) => input.take(n),
    async: (input, _, n: number) => takeAsync(input, n),
    parallel: (signal, n: number) => takeParallel(signal, n),
    example: { args: [2], expected: [1, 2] },
  }),
  tap: operator({
    sync: (input, _, c: ICallback) => tapSync(input, c),
    async: (input, signal, c: ICallback) =>
      tapAsync(untilAbortedAsync(input, signal), c),
    parallel: (_, c: ICallback) => tapParallel(c),
    example: { args: [() => {}], expected: [1, 2, 3] },
    callback: (hook) => [
      (n: number) => {
        hook(n);
      },
    ],
    awaits: [],
  }),
  takeWhile: operator({
    sync: (input, _, c: ICallback) => takeWhileSync(input, c),
    async: (input, signal, c: ICallback) =>
      takeWhileAsync(untilAbortedAsync(input, signal), c),
    example: { args: [(n: number) => n < 3], expected: [1, 2] },
    callback: (hook) => [(n: number) => after(hook(n), n < 3)],
  }),
  batch: operator({
    sync: (input, _, c: ICallback) => batchSync(input, c),
    async: (input, signal, c: ICallback) =>
      batchAsync(untilAbortedAsync(input, signal), c),
    example: {
      args: [(acc: number[]) => acc.length < 2],
      expected: [[1, 2], [3]],
    },
  }),
  dropLast: operator({
    sync: (input, _, n: number) => dropLastSync(input, n),
    async: (input, _, n: number) => dropLastAsync(input, n),
    parallel: (_, n: number) => dropLastParallel(n),
    example: { args: [1], expected: [1, 2] },
  }),
  mapPairwise: operator({
    sync: (input, _, c: ICallback) => mapPairwiseSync(input, c),
    async: (input, signal, c: ICallback) =>
      mapPairwiseAsync(untilAbortedAsync(input, signal), c),
    parallel: (_, c: ICallback) => mapPairwiseParallel(c),
    example: { args: [(a: number, b: number) => a + b], expected: [3, 5] },
  }),
  flat: operator({
    sync: (input, _, d?: number) => flatSync(input, d),
    async: (input, _, d?: number) => flatAsync(input, d),
    parallel: (_, d?: number) => flatParallel(d),
    example: { args: [1], expected: [1, 2, 3] },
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
    ...thrown
  }: { parallel?: number; throwOnRead?: number; error?: unknown } = {},
): { log: IInputLog; output: IOutput } {
  const input = tracked(values, thrown);
  const signal = new PipelineController(undefined, () => {});
  if (flow === "sync") {
    const iterator = spec.sync!(input.sync(), signal, ...args)[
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
      ? spec.async!(input.async(), signal, ...args)
      : parallelToAwaited(
          ParallelGenerator.create({
            generator: input.async(),
            parallelCount: parallel,
            signal,
            ...spec.parallel!(signal, ...args),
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
