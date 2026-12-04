# The tests

Rules for `tests/`, on top of the root [CLAUDE.md](../CLAUDE.md). An operator's or resolver's tests come in two layers (#87): operator tests, which call its functions directly, and a small pipeline block, which goes through `Yielded.from`. [`generators/map.test.ts`](generators/map.test.ts) is the example to follow.

## Layout

- One file per operator or resolver: `generators/<name>.test.ts` or `resolvers/<name>.test.ts`.
- In it, operator tests first: a `describe` per implementation, named after the function (`mapAsync`, `mapParallel`, `<name>Sync`), with a `test` per behaviour. Then one `describe("<name> in a pipeline")` block.
- What every operator shares is tested once for all of them, in its own file, not in each operator's: abort (`signal.test.ts`, `operator-signal.test.ts`), disposing (`resolvers/dispose.test.ts`), an error reaching the caller (`generators/errors.test.ts`), and a failing callback stopping the pipeline and closing the source (#257 adds those tests).
- Closing the source when a step stops early (`take`, `first`, `takeWhile`) and errors after a stop have no shared file yet: their tests stay in the operator's own file until one exists.
- Each method's types are #88's job, not these files'.

## Operator tests

They call `<name>Async`, `<name>Sync`, or the config `<name>Parallel` makes, with an input from a helper in [`utils/operatorInputs.ts`](utils/operatorInputs.ts). They cover the operator's own behaviour:

- its results and their order, and the index it passes to callbacks;
- an empty input, and edge values such as `count <= 0`;
- a callback that throws or rejects: the error reaches the reader, and the input is closed;
- closing the input when the reader stops early, and reading nothing until it's read;
- in the parallel flow, how many callbacks run at once and the order results come out in.

Where the sync flow calls a native Iterator helper (`map`, `filter`, `take` and the others `src/CLAUDE.md` lists), there's no `<name>Sync` and no sync operator tests: the pipeline block covers the sync flow, and the native helper isn't tested again.

### The input helpers

- `asyncInput(values)`: an async generator over `values`. `input.apply(mapAsync, mapper)` calls the operator the way `AsyncYielded` does, with the input first.
- `parallelInput(values, { parallel })`: `input.apply(mapParallel, mapper)` makes the config and runs it in a `ParallelGenerator` with `parallel` and the pipeline, the way `ParallelYielded` does, then reads it as a resolver does: up to `parallel` items at once, each as it settles.
- `input.log.reads` is how many items the operator read from the input, and `input.log.closed` whether it closed it.
- Read the result with `Array.fromAsync(...)`, or `for await` to stop early.

Always call an operator through `apply`, never directly: its internal signature changes (#258 moved the signal holder last), and then only `apply` changes. When the first operator needs one, add to `operatorInputs.ts`, not to its test file:

- `syncInput(values)`, for a `<name>Sync`, whose `apply` calls it as `Yielded` does.
- An `applyWithSignal`, for an operator that takes the pipeline last (`flatMapAsync`, `sortedAsync`, `batchParallel`), passing it as `AsyncYielded.#nextWithSignal` and `ParallelYielded` do, and a `signal` option for the input's pipeline.

In parallel operator tests, type the callback's parameters (`(n: number) => n * 2`): the item type reaches `<name>Parallel` only through its return type, so TypeScript can't infer it from the input.

## Pipeline tests

One or two cases per flow show that the operator is wired up there: the method exists, its results reach a resolver, and a sync pipeline's resolver returns the value, not a `Promise`. Add a case only for what differs by flow and the operator tests can't reach, such as the sync `map` not awaiting a `Promise`.

- `describe.each(flows)` runs a block in each flow, and `fromFlow(flow, values)` makes a new pipeline for it (from [`utils/flows.ts`](utils/flows.ts)): `Yielded.from(values)`, then `.awaited()` or `.parallel(2)`. A pipeline can be read once, so each test makes its own.
- `expectItems(flow, actual, expected)` compares the items, in order except in the parallel flow.

## Porting the old tests

Until each group is ported (#89–#95), most files still run every case through `createTestSets` in seven pipelines. When porting an operator, delete the old tests its new ones cover, and list in the PR what was deleted and what covers it now. New tests don't use `createTestSets`; once no test does, delete it.
