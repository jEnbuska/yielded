# The tests

Rules for `tests/` and for each operator's and resolver's own tests, in `src/operators/<name>/tests/` and `src/resolvers/<name>/tests/`, and for the tests of sources, in `src/from/tests/`, on top of the root [CLAUDE.md](../CLAUDE.md). Operators and resolvers are tested from two tables, which drive the tests every method shares, while each method's own file tests only what's its own (#87). [`src/operators/map/tests/map.test.ts`](../src/operators/map/tests/map.test.ts) and [`src/resolvers/reduce/tests/reduce.test.ts`](../src/resolvers/reduce/tests/reduce.test.ts) are the examples to follow.

## Layout

- [`utils/operators.ts`](utils/operators.ts) and [`utils/resolvers.ts`](utils/resolvers.ts): the tables, one entry per method. An entry says how each flow calls the method's functions, and what the shared tests need to know about it. They're the only files that call `<name>Async`, `<name>Sync` and `<name>Parallel` by their internal signatures, so when one changes (#258 moved the signal holder last), its table line changes, not the tests.
- [`contracts/`](contracts/): what every method does, run for each table entry in each flow it has.
  - `operators.test.ts` and `resolvers.test.ts` call the functions directly:
    - an operator reads nothing until it's read, yields nothing from an empty input, and closes its input when it's returned early, even before its first read (so far in the sync flow: #409 adds the async flow and #413 the parallel flow);
    - a sync resolver returns the value itself, and the others a `Promise`;
    - both pass on an error their input throws, an `Error` or `undefined` (`errorsOf` in [`utils/cases.ts`](utils/cases.ts)), since a falsy error is as much an error as any other (#397);
    - for a method with a callback, it isn't called on an empty input, and a callback that throws or rejects, with an `Error` or `undefined`, is the error the caller gets. The input is closed and nothing more is read (in the parallel flow, nothing past what was in flight), no callback starts after it, even when calls were waiting behind a slow one that failed (#270), and a later error from the input is never left unhandled;
    - in the parallel flow, up to `parallel` callbacks run at once.
  - `wiring.test.ts` goes through `Yielded.from(...)`. In each flow, the method exists exactly where its entry has that flow, and its example's result reaches the caller.
- `src/operators/<name>/tests/<name>.test.ts` and `src/resolvers/<name>/tests/<name>.test.ts`: one file per method, beside its code, for its own behaviour (below).
- What spans a whole pipeline has its own files: abort in `signal.test.ts` and `operator-signal.test.ts`, disposing in `resolvers/dispose.test.ts`, an error reaching the caller in `generators/errors.test.ts`, and the sync flow against `Iterator.from`, written out, in `sync-native.test.ts` (#411). #257 adds a failing callback stopping the pipeline to `contracts/`, for every table entry. Closing the source when a step stops early (`take`, `first`, `takeWhile`) and errors after a stop have no shared file yet, so their tests stay in the method's own file until one exists.
- Each method's types are in [`types.test.ts`](types.test.ts) (#88), not in these files.

## A table entry

The key is the public method's name. An entry has:

- `sync`, `async` and `parallel`: one line each, calling the function as `Yielded`, `AsyncYielded` and `ParallelYielded` (or their resolver classes) do. The input comes first, then the pipeline's signal where the class passes it, then the arguments, such as `flatMapAsync(input, signal, callback)`. For a native Iterator helper, call it on the input (`input.map(mapper)`). `parallel` returns the config. Leave out a flow the method doesn't have: `wiring.test.ts` checks that the class agrees.
- Type a callback parameter as `ICallback`. These tests check behaviour, and `types.test.ts` checks the types.
- `example`: a call over `input` (by default `[1, 2, 3]`) and its result. An operator's example yields at least one item.
- `callback(hook)`, for a method with a callback: the arguments, with a callback that calls `hook` with the item and then does what the example's does, through `after(hook(n), value)`.
- `awaits`: the flows that await a `Promise` from the callback, by default `async` and `parallel`.

When a contract fails for a new entry, either the entry is wrong (its `awaits` doesn't match what the flows do, say), or it's a bug: write a `bug` ticket. Don't make a contract skip a method. If a kind of method needs the contracts to know something new (a resolver that reads its whole input before it calls its callback, say), add a field to the table's spec, and its use in the contracts, in the PR that needs it.

## A method's own tests

- `describeOperator(name, cases)` or `describeResolver(name, cases)` runs each case in every flow the method has, as `<name> › <flow> › <case>`. A case has `input` and `args`, then `expected` or `throws`, and `flows` to run it in only some flows. The parallel flow's arrays are compared without their order.
- Cover what's the method's own: its results, the index it passes, edge values (`count <= 0`, a resolver's result on an empty input), the errors it throws itself, and what its callback's return value means. Leave what the contracts check to them.
- Type a case's callback parameters (`(n: number) => n * 2`).
- Then, where the flows differ, plain tests in a `describe("<name>, where the flows differ")`, such as `map` not awaiting a `Promise` in the sync flow. Call the function with `runOperator` or `runResolver`, or go through `Yielded.from`.

## The helpers

- `runOperator(flow, spec, values, args, { parallel, throwOnRead, error })` runs a table entry over a tracked input. Its `output` has `next()`, `return()` and `toArray()`, async in every flow. The parallel flow reads it as a resolver does: up to `parallel` items at once, each as it settles.
- `runResolver(...)` takes the same arguments. `call()` returns what the resolver returns, the value itself in the sync flow, and `result()` is a `Promise` of it.
- `tracked(values, { throwOnRead, error })` ([`utils/inputs.ts`](utils/inputs.ts)): an input whose `log` has `reads` and `closed`, as `sync()` or `async()` generators. Its read number `throwOnRead` throws `error`, by default `Error("input")`. A call to its `return()` sets `closed` too, since a generator returned before it starts doesn't run its `finally`. It's also a tracked source for `Yielded.from`.
- [`utils/flows.ts`](utils/flows.ts): `flows`, `flowsOf(entry)`, `fromFlow(flow, values)`, which makes a new pipeline (`Yielded.from(values)`, then `.awaited()` or `.parallel(2)`), and `expectResult`.

## Porting the old tests (#89–#95)

Until each group is ported, most files still run every case through `createTestSets` in seven pipelines. To port a method:

1. Add its table entry.
2. Write its cases.
3. Delete the old tests that the cases, the contracts and `wiring.test.ts` now cover, and list in the PR what was deleted and what covers it now.

An old test that spans the pipeline and that no shared file covers yet stays, in a `describe` that names the ticket that will replace it, like `reduce`'s block for #257. New tests don't use `createTestSets`. Once no test does, delete it.
