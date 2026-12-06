import type { IYieldedAsyncGenerator } from "../../src/generators/async/types.ts";
import {
  PipelineController,
  type PipelineSignal,
} from "../../src/general/PipelineSignal.ts";
import type { IYieldedSyncGenerator } from "../../src/generators/sync/types.ts";
import {
  reduceAsync,
  reduceParallel,
} from "../../src/resolvers/apply/reduce.ts";
import {
  toLastAsync,
  toLastParallel,
  toLastSync,
} from "../../src/resolvers/apply/toLast.ts";
import {
  type IParallelResolverSubConfig,
  ParallelGeneratorResolver,
} from "../../src/resolvers/parallel/ParallelGeneratorResolver.ts";
import {
  after,
  describeCases,
  type ICallback,
  type ICase,
  type IHook,
} from "./cases.ts";
import { defaultParallel, flowsOf, type IFlow } from "./flows.ts";
import { tracked, type IInputLog } from "./inputs.ts";

// The resolver table (tests/CLAUDE.md): how each flow calls each resolver.
// It's the only place resolver tests meet internal signatures.

/** How the tests call one resolver, and what the contract tests need to know. */
export interface IResolverSpec<TArgs extends unknown[]> {
  /**
   * One per flow the resolver has, each calling it as YieldedResolver,
   * AsyncYieldedResolver and ParallelYieldedResolver do: the input first,
   * then the pipeline's signal where the class passes it, then `args`.
   * `parallel` gives the config ParallelYieldedResolver runs. Left out where
   * the flow doesn't have it.
   */
  sync?(
    input: IYieldedSyncGenerator<any>,
    signal: PipelineSignal,
    ...args: TArgs
  ): unknown;
  async?(
    input: IYieldedAsyncGenerator<any>,
    signal: PipelineSignal,
    ...args: TArgs
  ): Promise<unknown>;
  parallel?(
    signal: PipelineSignal,
    ...args: TArgs
  ): IParallelResolverSubConfig<any, unknown>;
  /**
   * A call over `input` (by default `[1, 2, 3]`), and what it returns. The
   * contract and wiring tests run it.
   */
  example: { input?: unknown[]; args: NoInfer<TArgs>; expected: unknown };
  /**
   * For a resolver that takes a callback: arguments whose callback calls
   * `hook` with the item, then does what `example`'s does (see `after`).
   */
  callback?: (hook: IHook) => [...TArgs];
  /** The flows that await a Promise its callback returns. By default async and parallel. */
  awaits?: IFlow[];
  /** Whether the parallel flow runs its callback one call at a time (`reduce`). */
  oneAtATime?: boolean;
}

const resolver = <TArgs extends unknown[]>(spec: IResolverSpec<TArgs>) => spec;

export const resolvers = {
  reduce: resolver({
    sync: (input, _, reducer: ICallback, ...initial: [] | [unknown]) =>
      input.reduce(reducer, ...(initial as [unknown])),
    async: (input, _, reducer: ICallback, ...initial: [] | [unknown]) =>
      reduceAsync(input, reducer, ...(initial as [unknown])),
    parallel: (signal, reducer: ICallback, ...initial: [] | [unknown]) =>
      reduceParallel(signal, reducer, ...(initial as [unknown])),
    example: { args: [(acc: number, n: number) => acc + n], expected: 6 },
    callback: (hook) => [
      (acc: number, n: number) => after(hook(n), acc + n),
      0,
    ],
    oneAtATime: true,
  }),
  toLast: resolver({
    sync: (input, _, count: number) => toLastSync(input, count),
    async: (input, _, count: number) => toLastAsync(input, count),
    parallel: (_, count: number) => toLastParallel(count),
    example: { args: [2], expected: [2, 3] },
  }),
} satisfies Record<string, IResolverSpec<any>>;

export type IResolverName = keyof typeof resolvers;

/**
 * Runs `spec` in `flow` over `values`, with an input that logs what's read
 * and whether it's closed. `call()` returns what the resolver returns: the
 * value itself in the sync flow, which also throws synchronously.
 */
export function runResolver<TArgs extends unknown[]>(
  flow: IFlow,
  spec: IResolverSpec<TArgs>,
  values: unknown[],
  args: TArgs,
  {
    parallel = defaultParallel,
    throwOnRead,
  }: { parallel?: number; throwOnRead?: number } = {},
): { log: IInputLog; call(): unknown; result(): Promise<unknown> } {
  const input = tracked(values, { throwOnRead });
  const signal = new PipelineController(undefined, () => {});
  const call = () => {
    switch (flow) {
      case "sync":
        return spec.sync!(input.sync(), signal, ...args);
      case "async":
        return spec.async!(input.async(), signal, ...args);
      case "parallel":
        return ParallelGeneratorResolver.run({
          generator: input.async(),
          parallelCount: parallel,
          signal,
          ...spec.parallel!(signal, ...args),
        });
    }
  };
  return { log: input.log, call, result: async () => call() };
}

/**
 * The resolver's own cases (tests/CLAUDE.md), each run in every flow the
 * resolver has, as `<name> › <flow> › <case>`.
 */
export function describeResolver<TName extends IResolverName>(
  name: TName,
  cases: Record<string, ICase<(typeof resolvers)[TName]["example"]["args"]>>,
) {
  const spec: IResolverSpec<any> = resolvers[name];
  describeCases(name, flowsOf(spec), cases, (flow, input, args) =>
    runResolver(flow, spec, input, args).result(),
  );
}
