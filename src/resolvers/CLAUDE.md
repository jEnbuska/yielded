# The resolvers

Rules for `src/resolvers/`, on top of [`src/CLAUDE.md`](../CLAUDE.md), which says how a pipeline runs as a whole. Paths are from `src/`.

## What a resolver is

- **A resolver is an async function over the pipeline** (`resolvers/*.ts`), which reads it with `for await`. Leaving that loop early closes the source.
- **Its callback is sync, and its type refuses a `Promise`** (`INotPromise` in `types.ts`; the maintainer's decision of 2026-12-18): a `Promise` a callback returns is not awaited. Async work goes in an operator before it.
- **It checks its arguments before it reads anything**, as the native helpers and `Array.prototype.toSorted` do, with `assertIsCallback` and `asCount` of `operators/utils.ts`. A resolver is called through an async function (`createPipeline` in `pipeline/createPipeline.ts`), so what it throws there is a rejection, not a throw at the call.
- **One that has its answer leaves its loop**, which closes the pipeline and its source: `first`, `find`, `some` and `every`.
- **A resolver has no closing code of its own.** One that leaves its loop or fails in it has the pipeline closed by `for await`, and one that refuses its arguments, before it reads, has it closed by `createPipeline`, unless the pipeline was read already.
- **A pipeline is read once** (decision 47; `createPipeline` in `pipeline/createPipeline.ts`): a second resolver rejects with a `TypeError` as its `for await` asks for the iterator. So a resolver never meets a pipeline that was read before.

## The files

- `collect.ts`: every item, in a collection: `toArray`, `toSet`, `toSorted`, `toSortedIncrementally`, `toReversed`, `toLast`.
- `fold.ts`: one value of all the items: `count`, `sumBy`, `minBy`, `maxBy`, `groupBy`, `reduce`.
- `pick.ts`: one item, or a yes or no: `first`, `last`, `find`, `some`, `every`.
- `run.ts`: nothing: `forEach`, `consume`.

## Adding a resolver

Before adding one that folds the items into a value, check that it is typed better than `reduce` would be: that is when the maintainer wants one.

1. The function, in the file of its kind: `(pipeline: AsyncIterable<T>, …args) => Promise<…>`.
2. `pipeline/createPipeline.ts`: its name in `resolvers`.
3. `types.ts`: its signature in `IYieldedPipeline`, with the JSDoc a user sees: what it returns, what an empty pipeline gives, what it rejects with, and an `@example` with its real output.
4. The README: a line in the "Resolvers" table.
5. Tests, as `tests/CLAUDE.md` says: its cases in `tests/resolvers.test.ts`, that it closes the source if it stops early, and its types in `tests/types.test.ts`.
6. `changes/<ticket>.md`.
