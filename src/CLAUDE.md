# The library's code

Rules for `src/`, on top of the root [CLAUDE.md](../CLAUDE.md).

## Public API

- The public API is exactly what [`index.ts`](index.ts) exports: the `Yielded` class and the `IYielded`, `IAsyncYielded` and `IParallelYielded` types, with every method they declare. Anything else in `src/` is internal and may change freely.
- A change to the public API's behaviour or types is a breaking change unless it only adds something or fixes a behaviour that contradicts the docs. Breaking changes need the user's OK and a `**BREAKING: ` entry under `### Changed` (or `### Removed`) in the ticket's `changes/<ticket>.md` that says how to migrate. The version number is the user's, in the release PR.

## The three flows

Every operator and resolver exists in up to three flows, chosen by the pipeline it's called on:

- **sync**: `Yielded<T>` (`flows/sync/Yielded.ts`), over a sync generator. Resolvers return the value itself.
- **async**: `AsyncYielded<T>` (`flows/async/AsyncYielded.ts`), after `.awaited()` or from an async source. Items are awaited one at a time, in order, and resolvers return a `Promise`.
- **parallel**: `ParallelYielded<T>` (`flows/parallel/ParallelYielded.ts`), after `.parallel(n)`. Up to `n` items are in flight at once through `flows/parallel/ParallelGenerator.ts`, and resolvers return a `Promise`.

Where things are ([`README.md`](README.md) maps every folder):

- `operators/<name>/index.ts`: an operator (a step that yields to the next one): its interface with the JSDoc, and its `<name>Async` and `<name>Parallel` implementations, and `<name>Sync` unless the sync flow calls a native Iterator helper (see below).
- `resolvers/<name>/index.ts`: a resolver (a terminal step that returns a value) in the same layout, wired up in `flows/{sync,async,parallel}/*Resolver.ts`.
- Beside each `index.ts`: the method's page, `README.md` ("Docs" below), and its own tests, in `tests/`. Those tests follow [`tests/CLAUDE.md`](../tests/CLAUDE.md): read it before writing or changing one.
- `operators/utils/` and `resolvers/utils/`: helpers that several operators or resolvers share.
- `from/`: how `Yielded.from` reads its source, with its page and tests, in the same layout.
- `operators/types.ts` and `resolvers/types.ts`: the interfaces the three classes share, typed by flow with `IYieldedFlow` and `IYieldedOf` (`flows/types.ts`) and `IResolverResult` (`resolvers/types.ts`).

Rules:

- An operator or resolver behaves the same in every flow it exists in, apart from what the flow itself changes (sync vs. `Promise`, order and concurrency in `parallel`). Where `parallel` gives a different order or buffers, its docs say so ("Docs" below).
- A sync resolver never returns a `Promise`. Wire each class to its own flow's implementation: `<name>Sync` or the native helper for `Yielded`, `<name>Async` for `AsyncYielded`, `<name>Parallel` for `ParallelYielded`.
- Operators are lazy: nothing runs until the pipeline is consumed. An operator that has to buffer, such as `dropLast`, says so in its docs ("Docs" below).
- Stopping early (`take`, `first`, `find`, `some`, `every`, an error, an `AbortSignal`) closes the source: its generator's `finally` blocks run. Every flow stops through the pipeline's `IPipelineSignal`, as [`STOPPING.md`](pipeline/STOPPING.md) describes: read it before changing how anything stops, and extend that model rather than adding a check, a flag or a listener of another kind.
- Errors thrown by a callback or a source reach the caller, from the resolver, in every flow. Invalid arguments throw a `RangeError` or `TypeError` when the method is called, not when the pipeline runs, with a message that names the method and the value.

## Code style

- **Functional by default.** Prefer small composable functions and closures to classes, imperative state machines or a check added for one bug. Keep a class only where the platform needs one (for example to extend `Iterator` and inherit its helpers) or a measured speed cost does, and say why.
- **Each thing is done in one place.** Before adding logic, check that no other layer already does it, such as a check of the signal that a source or a wrapper already makes. Don't nest class extensions further than the flows need.
- **The same thing has the same name.** `signal` is the `IPipelineSignal`, `abortSignal` the user's `AbortSignal`, `parallelCount` the number of items in flight, `source` only the pipeline's source. A function that takes the `IPipelineSignal` takes it right after its input, or first when it has none.
- **No inline empty functions.** Catch a rejection that has nowhere to go with `ignoreError` (`utils/ignoreError.ts`), not `() => {}`.

## Native Iterator helpers and runtimes

Where an `Iterator.prototype` helper has the same name (`map`, `filter`, `take`, `drop`, `flatMap`, `reduce`, `toArray`, `forEach`, `some`, `every`, `find`), `Yielded` and `YieldedResolver` call it directly on the generator, with no `<name>Sync` function. There are no polyfills and no fallbacks.

- Where the native helper's behaviour is defined (argument coercion, errors, closing the source), the async and parallel versions follow it. For example, `flatMap`'s mapper must return an iterable or an iterator in every flow, and a string or a plain value throws a `TypeError`.
- Code must run on the oldest runtimes the library supports: Node.js 22 (`engines`) and Chrome/Edge 122, Firefox 131 and Safari 18.4. They all have the Iterator helpers and `Promise.withResolvers`, so use those directly. The bundle's syntax is ES2022 (`tsdown.config.ts`). A built-in newer than these runtimes needs the user's OK, since it raises the supported versions, which is a breaking change.

## Docs

The docs are in three places, and only one of them is the reference:

- **The method's page is the reference.** Each operator has `operators/<name>/README.md`, each resolver `resolvers/<name>/README.md`: every flow, what it buffers and reads ahead, how it stops, what it throws, edge cases and examples. Rules many methods share are in `docs/topics/`, and pages link to them rather than repeat them. `docs/README.md` is the index and links every page.
- **The JSDoc summarises and links.** On the method's interface in its `index.ts`, about 20 lines at most: what it does and its base behaviour, one sentence for each flow difference that can surprise, one or two examples, and the `@see` link to its page.
- **The README summarises.** One line per method and a link to its page.

A method without a page yet keeps its full JSDoc as its reference until its page is written ([#278](https://github.com/jEnbuska/yielded/issues/278) and its sub-issues). None of the three may contradict another.

- A behaviour change updates the page in the same PR, and the JSDoc and the README too if the base behaviour or the surprise they mention changes.
- Every example shows the real output, as `// => <value>` on the line after it, or after the call it shows. In the async and parallel flows, `await` the resolver, so the output is the value, not a `Promise`. Run each example before committing it.
- When code and docs disagree, find out which one is intended before changing either. If the code is wrong, that's a bug ticket.

### A method's page

[`operators/takeWhile/README.md`](operators/takeWhile/README.md) is the template. Its `##` sections, in this order, leaving out any that has nothing to say:

1. The title, `` # `<name>(<parameters>)` ``, then a one-line summary and the base example.
2. **Base behaviour:** what it does, in the sync flow's terms.
3. **In each flow:** `### Sync`, `### Async` and `### Parallel`, each with what differs there and an example. A surprise gets a bold lead sentence, an example of it and how to avoid it.
4. **Buffering and reading ahead:** what it holds, and how far the source is read ahead of what it yields.
5. **Stopping and closing:** when it closes the source, and what happens to work still running.
6. **Errors:** what it throws itself, and what happens to errors before and after it stops.
7. **Edge cases:** an empty source, an endless one, argument limits, types.
8. **See also:** the topic pages it links to, and related methods.

A topic page explains one rule for every method it applies to, with an example of its own, and doesn't list each method's details: those stay on the method's page.

### Links

- From the JSDoc, the README and anything else that isn't a page, link the page on `main` with an absolute URL. In the JSDoc, it's the last tag:

  ```ts
  @see {@link https://github.com/jEnbuska/yielded/blob/main/src/operators/<name>/README.md | <name> in the docs}
  ```

  In the README: ``See [`<name>` in the docs](https://github.com/jEnbuska/yielded/blob/main/src/operators/<name>/README.md).``

  `main` only gets releases, so a published version links to the latest release's docs. A page added on `dev` 404s until the next release; that's expected.

- From one page to another (each `README.md` beside the code, and the pages in `docs/`), link with relative paths, such as `../../../docs/topics/stopping-early.md` from a method's page, or `../../../docs/topics/parallel-order.md#reading-ahead` for a section, so they work on every branch.
- A method without a page is named in code formatting, with no link.
