# The tests

Rules for `tests/`, on top of the root [CLAUDE.md](../CLAUDE.md). Every test goes through the public `Yielded(source, …operators)`, not through the generators or the runner's internals, so the tests hold when the internals change.

## Layout

- [`operators.test.ts`](operators.test.ts): what each operator gives, and what its arguments throw.
- [`resolvers.test.ts`](resolvers.test.ts): what each resolver returns, and that one that has its answer closes the source.
- [`runner.test.ts`](runner.test.ts): what the runner itself decides: its sources, what it reads and closes, that only `Yielded.await()` awaits, where errors go, that an operator is used once, and the pipeline as an iterator.
- [`parallel.test.ts`](parallel.test.ts): `Yielded.parallel(count, …)`: order, how many awaits are in flight, reading ahead, errors.
- [`signal.test.ts`](signal.test.ts): the `signal` option.
- [`types.test.ts`](types.test.ts): the types, with `expectTypeOf` and `@ts-expect-error`. Its pipelines do run, so give them real values.
- [`stress/`](stress): large inputs (`pnpm test:perf`).
- [`scripts/`](scripts): the tests of `scripts/` (`pnpm test:scripts`).

## Writing a test

- An operator or a resolver is tested in both flows with `describe.each(flows)` from [`utils.ts`](utils.ts): `pipe(source, …operators)` gives a sync pipeline, and an async one over the same items as Promises, through `Yielded.await()`. Await the resolver's result in both: awaiting a plain value gives it.
- `tracked()` and `trackedAsync()` give a source that counts its `reads` and tells when it's `closed`, over given items or without end. Use them for anything about laziness, reading ahead or closing.
- `later(value, ms)` is a `Promise` that resolves after a delay.
- Type a case's callback parameters (`(n: number) => n * 2`) where `pipe` is used, since it is untyped.
- A new operator gets its cases in `operators.test.ts`, in both flows, a line in the empty-source test, and its types in `types.test.ts`. A new resolver likewise, in `resolvers.test.ts`.
- A test of timing compares counts and order, not durations, apart from a generous upper bound where "right away" is the point.
