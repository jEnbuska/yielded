# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

The entries for the next release are in [`changes/`](changes/README.md), one file per ticket, and are added here when it is released.

## [3.0.0] - 2026-12-25

### Changed

- **BREAKING: Node.js 22 or newer is required** (`engines.node` is `>=22`, was `>=20.4.0`). Node 20 reached end of life in April 2026. CI tests on Node 22, 24 and 26.
- **BREAKING: the browser floor is raised to Chrome 122, Edge 122, Firefox 131 and Safari 18.4** (was Chrome 90, Edge 90, Firefox 88 and Safari 16.4). The library now calls the native Iterator helpers and `Promise.withResolvers` directly.
- `forEach`'s callback is typed as returning `void` in every flow, like the native `Iterator.prototype.forEach`. In the async and parallel flows, a Promise the callback returns is not awaited and its rejection is not caught, while a callback that throws makes `forEach` reject with its error and close the source.

### Removed

- **BREAKING: the `lift` operator is removed** from the sync and async flows ([#438](https://github.com/jEnbuska/yielded/issues/438)). Call the middleware with the pipeline yourself and start a new pipeline from what it returns: `Yielded.from(middleware(pipeline))` instead of `pipeline.lift(middleware)`. The middleware now gets the pipeline itself, which is an iterable (an async iterable in the async and parallel flows) and not a generator: read it with `for...of` or `for await...of`, or take its iterator with `pipeline[Symbol.iterator]()`.
- **BREAKING: the `sorted` operator is removed** from the sync and async flows ([#438](https://github.com/jEnbuska/yielded/issues/438)). Use the `toSorted` resolver, which takes the same comparator, and start a new pipeline from its array: `Yielded.from(pipeline.toSorted(compare))` instead of `pipeline.sorted(compare)`. In the async flow, await the array first, and add `awaited()` to go on in the async flow: `Yielded.from(await pipeline.toSorted(compare)).awaited()`.
- **BREAKING: `Yielded.from` no longer takes a `Promise`** ([#438](https://github.com/jEnbuska/yielded/issues/438)). A Promise of an iterable or of an async iterable is now a type error; it used to be accepted by the types, and then threw a `TypeError` when the pipeline was read. Await the Promise first: `Yielded.from(await promise)`. For a Promise of an iterable that gives a sync pipeline: add `awaited()` for an async one. In plain JavaScript, a Promise passed to `Yielded.from` is now handled like any other value that isn't iterable: it becomes the pipeline's only item.
- The polyfills for the Iterator helpers and `Promise.withResolvers`, and the `Yielded.__USE_POLYFILL_ONLY__` test switch

### Fixed

- `Yielded.reduce` (the sync flow) returns the reduced value, as its type says, instead of a Promise of it
- `first()` closes the source after the first item in the sync and async flows, as the parallel flow already did, so the source's cleanup (such as a generator's `finally` block) runs
- Async `reduce` stops reading and closes the source as soon as the reducer throws, and rejects with the reducer's error, instead of reading the source to the end and leaving the reducer's error as an unhandled rejection when the source failed too ([#144](https://github.com/jEnbuska/yielded/issues/144))
- The parallel flow no longer writes errors to the console with `console.warn`; they only reach the caller, through the rejected promise, as in the sync and async flows ([#146](https://github.com/jEnbuska/yielded/issues/146))
- `reduce` without an initial value passes the item's index to the reducer in the async and parallel flows, starting at `1` like the native `Iterator.prototype.reduce`, instead of starting at `0` ([#147](https://github.com/jEnbuska/yielded/issues/147))
- Async `find` passes the item's index to the predicate, like the sync and parallel flows, instead of `0` for every item ([#148](https://github.com/jEnbuska/yielded/issues/148))
- Parallel `minBy` and `maxBy` call the selector on every item, with the indexes `0 … n-1`, as the sync and async flows do. They skipped an index, and with a single item they never called the selector, so a selector that throws returned that item, or the default, instead of rejecting ([#149](https://github.com/jEnbuska/yielded/issues/149))
- `toSorted` puts `undefined` items last and never passes them to the comparator, like `Array.prototype.toSorted`, instead of sorting them as the string `"undefined"` ([#151](https://github.com/jEnbuska/yielded/issues/151))
- The types of `find`'s predicate and `maxBy`'s selector take the item's index as their second argument, `(next, index)`, as they already did at runtime, in every flow
- In the async and parallel flows, the type of `sumBy`'s mapper may return a `Promise` of the number, which it already awaited at runtime
- Disposing a pipeline (`using`, `await using`, `[Symbol.dispose]()`, `[Symbol.asyncDispose]()`) closes it, so the source's `finally` runs. The parallel flow has `[Symbol.asyncDispose]` too, so `await using` works there
- Sync and async `minBy` and `maxBy` close the source when the selector throws on the first item, so the source's `finally` blocks run, as they already did for a throw on a later item ([#171](https://github.com/jEnbuska/yielded/issues/171))
- Switching from `parallel` back to sequential (`for await`, `.awaited()`, `.parallel(m)`): an error thrown upstream, by a callback or the source, now rejects the pipeline instead of hanging and becoming an unhandled rejection ([#174](https://github.com/jEnbuska/yielded/issues/174))
- Switching from `parallel` back to sequential (`for await`, `.awaited()`, `.parallel(m)`): stopping early (`break`, `take`, `first()`, a downstream callback throwing) now closes the source, so its `finally` runs ([#175](https://github.com/jEnbuska/yielded/issues/175))
- `reversed` and `toReversed` take linear time in every flow, instead of quadratic time: 200,000 items took seconds ([#179](https://github.com/jEnbuska/yielded/issues/179))
- `flat(depth)` coerces `depth` like `Array.prototype.flat`: `NaN`, `null` and a depth between 0 and 1 flatten nothing, instead of one level
- Sync and async `flatMap` call `return()` on an inner iterator that isn't iterable when the pipeline stops early, as the native `Iterator.prototype.flatMap` does
- Parallel `flatMap` closes the mapper's inner iterables when the pipeline stops early, as the sync and async flows do: an inner generator's `finally` runs and an inner iterator's `return()` is called
- `flatMap` iterates a mapper result that is an iterable function (a function with a `Symbol.iterator` method), as the native `Iterator.prototype.flatMap` does, instead of yielding the function as one item
- The `minBy()` and `maxBy()` docs said they return `undefined` on an empty source. Without a `defaultValue` they throw a `TypeError`, and the docs now say so.

## [2.1.0] - 2026-02-22

### Added

- **Example projects** under `examples/` that verify the package works when consumed as a dependency:
  - `examples/node-ts` — barebones Node.js TypeScript project demonstrating sync and async pipelines
  - `examples/react-vite` — Vite 7 + React 19 app wired through Yielded with a counter button
- **Cross-browser Playwright test suite** in `examples/react-vite/tests/app.spec.ts` covering Chromium, Firefox, WebKit (Safari), and Edge
- CI jobs for both example projects (`test-example-node`, `test-example-react`)
- `test:examples`, `test:example:node`, `test:example:react` npm scripts in root `package.json`
- `check-all` now includes example project verification
- `npm run link` script for local integration testing before publishing

### Changed

- **Bundle size reduced by 57%** (55.46 KB → 23.45 KB): enabled `minify: true` in tsup and replaced `using` keyword with `try/finally` blocks, eliminating the tsup-generated polyfill helpers
- **TypeScript declarations fixed**: switched from `tsc --emitDeclarationOnly` to tsup's `dts: true` option — all types are now bundled into a single `dist/index.d.ts` with no cross-file `.ts` extension references, so consumer projects resolve types correctly without any extra tsconfig flags
- Build script now cleans `dist/` before building (`rm -rf dist && tsup`)
- `prettier` and `prettier:write` scripts now also cover `./examples`
- **Minimum Node.js version lowered to 20.4.0** (from 20.5.0): removing the `using` keyword (replaced with `try/finally`) eliminated the dependency on the flag-gated `using` syntax; `Symbol.dispose` and `Symbol.asyncDispose`, which are the only remaining runtime requirements, have been available since Node 20.4.0
- **Node.js CI matrix**: `test-example-node` CI job now runs on Node 20, 22, and 24 to verify compatibility across all current LTS releases
- Added `"engines": { "node": ">=20.4.0" }` to `package.json`

### Fixed

- Declaration files previously contained `.ts` extensions in import paths (e.g. `from "./sync/types.ts"`), which caused TypeScript errors in consumer projects that lacked `allowImportingTsExtensions`. Now fixed by bundling all types into one file.

## [2.0.0] - 2026-02-18

### Added

- 💣 - The parallel operation execution order might be different from on previous release. Added documentation change for parallel highlighting the fact that any order of the execution should not be assumed / expected.
- Significantly improve how the parallel generators are resolved, while adding the confidence of potentially edge cases previously not being not that well covered.
- Fixed the typing of awaited and parallel flatMap output that in some cases was assuming the output will include un awaited values even though async and parallel flatMap resolve those promises before chained to next.
- Added extensive test coverage for `flatMap` functionality

## [1.1.1] - 2026-02-11

### Added

- npm package badge to README for easier package discovery and installation
- Fixed inconsistencies when tranforming paralle stream to awaited stream

## [1.1.0] - 2026-02-11

### Added

- Comprehensive compatibility documentation in README
- Clear Node.js version requirement (20.5.0+) highlighting
- Browser support information with polyfill/Babel guidance for older browsers and Safari
- Documentation about ES2023 features (`using` keyword, `Symbol.dispose`, `Symbol.asyncDispose`)

## [1.0.1] - 2026-02-11

### Fixed

- Fixed bug in ParallelGenerator that was dropping values when using flatMap with async generators
- Fixed type definitions for async flat operations to properly handle awaited values

### Changed

- Improved handling of promise values in flat operations
- Refactored ParallelGenerator to remove overlapping code and improve reliability

## [1.0.0] - 2026-02-10

### Added

- Initial release of Yielded
- Lazy evaluation for synchronous iterables and asynchronous generators
- Parallel processing with configurable concurrency limits
- Unified API for both sync and async operations
- Native Iterator API extensions
- Full TypeScript support with comprehensive type inference
- Integrated AbortSignal support for canceling async operations
- Transformation operations: `map`, `filter`, `flatMap`, `flat`
- Slicing operations: `take`, `drop`, `takeLast`, `dropLast`, `takeWhile`
- Sorting and ordering: `sorted`, `reversed`
- Batching and grouping: `batch`, `chunkBy`, `groupBy`
- Async and parallel operations: `parallel`, `awaited`
- Utility operations: `tap`, `mapPairwise`, `lift`, `withSignal`
- Terminal operations: `toArray`, `toSet`, `toSorted`, `toReversed`, `reduce`, `forEach`, `consume`, `find`, `some`, `every`, `first`, `last`, `count`, `sumBy`, `minBy`, `maxBy`
- Comprehensive test coverage
- Full API documentation in README

[1.1.1]: https://github.com/jEnbuska/yielded/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/jEnbuska/yielded/compare/v1.0.1...v1.1.0
[1.0.1]: https://github.com/jEnbuska/yielded/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/jEnbuska/yielded/releases/tag/v1.0.0
