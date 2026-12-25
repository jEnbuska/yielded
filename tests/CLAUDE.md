# The tests

Rules for `tests/`, on top of the root [CLAUDE.md](../CLAUDE.md).

## Layout

- One file per operator or resolver: `generators/<name>.test.ts` or `resolvers/<name>.test.ts`.
- What spans a whole pipeline has its own files: abort in `resolvers/withSignal.test.ts`, disposing in `resolvers/dispose.test.ts`, and an error reaching the caller in `generators/errors.test.ts`.
- Most files run every case through `createTestSets` ([`utils/createTestSets.ts`](utils/createTestSets.ts)) in seven pipelines: sync, async and parallel ones.
- `scripts/` has the tests of `scripts/`, and `stress/` the stress tests. `pnpm test` leaves both out: `pnpm test:scripts` and `pnpm test:perf` run them (the root's "Commands").
