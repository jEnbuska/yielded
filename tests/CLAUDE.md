# The tests

Rules for `tests/`, on top of the root [CLAUDE.md](../CLAUDE.md). Every test goes through the public `Yielded(source, …operators)`, not through the generators or the runner's internals, so the tests hold when the internals change.

## Layout

- [`operators.test.ts`](operators.test.ts): what each operator gives, and what its arguments throw.
- [`resolvers.test.ts`](resolvers.test.ts): what each resolver returns, and that one that has its answer closes the source.
- [`runner.test.ts`](runner.test.ts): what the runner itself decides: its sources, what it reads and closes, that a `Promise` is awaited before the next operator reads it, where errors go, what a caller's own operator can do, and the pipeline as an async iterator.
- [`compose.test.ts`](compose.test.ts): `Yielded.compose(…)`: what it gives, using it again, and in a pipeline with `{ concurrent }` the order, how many items are in flight, what its copies share, reading ahead, when it reads and gives, errors.
- [`orders.test.ts`](orders.test.ts): the order in `concurrent: [count, order]`: what each order gives, and which items overtake which.
- [`furthest.test.ts`](furthest.test.ts): who goes on when several can: the job furthest down, in one pipeline, and what a composed operator does while the pipeline around it waits.
- [`traces.test.ts`](traces.test.ts): when each call starts in an ordered pipeline around a composed operator, on a clock that moves only when nothing else can go on: the maintainer's traces of `docs/concurrency-decisions.md`. Its clock ends the calls of one moment together, as the traces are written, or one after another, as real timers do.
- [`signal.test.ts`](signal.test.ts): the `signal` option.
- [`types.test.ts`](types.test.ts): the types, with `expectTypeOf` and `@ts-expect-error`. Its pipelines do run, so give them real values.
- [`stress/`](stress): large inputs, and random pipelines in every order compared with one item at a time (`pnpm test:perf`).
- [`scripts/`](scripts): the tests of `scripts/` (`pnpm test:scripts`).

## Writing a test

- An operator or a resolver is tested over both kinds of source with `describe.each(sources)` from [`utils.ts`](utils.ts): `pipe(items, …operators)` reads them from an array, and from an async iterable. Each kind goes through every runner (`src/runners/`): one item at a time, and `"one-per-step"`, `"many-per-step"` and `"unordered"` with a `concurrent` of 3 (the maintainer, 2026-12-23: "It's important that we run the tests that might fail in a way that they go through all 4 or the unners"). A case whose items `"unordered"` may give in another order compares them with `inAnyOrder`, and in order only when the source's `ordered` says so.
- The tests of the runner, the orders, `compose` and `signal` are written out one by one, with no `test.each` or `describe.each` (the maintainer, 2026-12-24: "kirjoita ilman eachia 'kovakoodattuna' jotta jokaisella testillä on selkeä kuvaus"). Each test's options are written in its own `Yielded(…)` call, so the test shows what it runs with. The tests are grouped in nested `describe` blocks: one for the behaviour, and under it one for each case, with a test for each setting (one item at a time, and each order with a `concurrent` above 1) whose title names the setting, and says what that setting gives where the settings differ. A long source or operator is a named helper in the `describe` that uses it, so a test is its pipeline, its options and what it expects.
- An operator with a callback is tested with a callback that returns a `Promise` too.
- A behaviour the language has too is tested beside it: the test runs the same thing natively (`for await`, `Iterator.from(…)` and its helpers, or async generators that read each other) and the pipeline, and expects the same of both, in a group whose title ends "as natively" or says "beside for await". `src/CLAUDE.md`'s "Checking a change" says when native decides.
- `tracked()` and `trackedAsync()` give a source that counts its `reads` and tells when it's `closed`, over the items they are given: `tracked(range(3))` is 1, 2 and 3, and `tracked(range(Infinity))` goes on without end. Use them for anything about laziness, reading ahead or closing. `gathered()` is an operator that holds every item and gives them at the end of the source, for tests of what an operator gives at the end of the source. `noting(name, returned, closing?)` is an operator that gives each item on and writes its name to `returned` when it is told to return, for tests of what is closed and when.
- `later(value, ms)` is a `Promise` that resolves after a delay.
- Type a case's callback parameters (`(n: number) => n * 2`) where `pipe` is used, since it is untyped.
- A new operator gets its cases in `operators.test.ts`, over both sources, a line in the empty-source test, and its types in `types.test.ts`. A new resolver likewise, in `resolvers.test.ts`.
- A test of timing compares counts and order, not durations, apart from a generous upper bound where "right away" is the point.
