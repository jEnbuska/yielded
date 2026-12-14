# The library's code

Rules for `src/`, on top of the root [CLAUDE.md](../CLAUDE.md).

## Public API

- The public API is exactly what [`index.ts`](index.ts) exports: the `Yielded` function, with the operators as its properties, and the `IYielded`, `IAsyncYielded`, `IYieldedOperator`, `IYieldedHandleNext`, `IYieldedSource` and `IYieldedOptions` types. Anything else in `src/` is internal and may change freely.
- A change to the public API's behaviour or types is a breaking change unless it only adds something or fixes a behaviour that contradicts the docs. Breaking changes need the user's OK. The version number is the user's, in the release PR.

## The runner

`Yielded(source, …operators, options?)` is a runner (#421). The maintainer decided its shape, and a change that goes against one of these needs their OK:

- **Every operator is a sync generator** (`operators/<name>.ts`). It yields an `IYieldedHandleNext` message that says what it needs next, and gets the next item back (`runner/protocol.ts`). It is finished when it returns, and its first `yield` comes before any item is read.
- **Only `Yielded.await()` awaits an item.** No operator and no resolver awaits its callback: a `Promise` a callback returns is an item like any other. An operator's output is awaited only when its message says `awaited: true`, which `operators/awaited.ts` alone does. `Yielded.parallel` is the other operator the runner awaits for: it yields `wait` for what it has in flight.
- **To the runner there is a source, the options, and operators.** `Yielded.parallel(count, …)` is an operator like any other, a generator in the same protocol, and `run` never looks inside it or treats it apart.
- **Sync or async is decided first, and that is all `run` decides** (`Yielded.ts`): the async loop runs when the source is async or an operator's first message says `awaited: true`, as those of `Yielded.await()` and `Yielded.parallel(count, …)` do.
- **The runner is one simple loop, and it pulls** (`runner/pipeline.ts`), in a sync and an async form of the same shape. It starts at the last operator: one that wants an item sends the loop back to the operator before it, down to the source, and one that gives an item sends it forward. It makes no iterator, stage or wrapper per operator, and none around the source or the finished pipeline: the loop reads the source itself, at index `-1`, and what `Yielded(…)` returns has the loop's own `next` and `return`. Nothing is read from the top down, so an operator that wants nothing, such as `take(0)`, never reads the source.
- **The loop checks the signal itself**, with a plain `signal.aborted`: there is no abort listener and no race. The sync loop checks before each read of the source, the async one at every step and after each await. So an abort doesn't interrupt what an async pipeline is awaiting: it is seen once that has settled. Without the `signal` option the loop checks a signal that is never aborted.
- **`Yielded.parallel(count, …)` runs its own operators** (`operators/parallel.ts`) with the same loop, never flattened into the operators around it. Where the runner would await, it keeps the promise and goes on, so each `Yielded.await()` in it has up to `count` outputs in flight, given on as they settle.
- **A resolver is a generator too** (`resolvers/*.ts`): each `yield` asks for an item, `END` says there are no more, and its return value is the result. `runner/resolve.ts` drives it over a sync or an async pipeline, so a resolver is written once.
- **The same operators and resolvers as before the runner, not the same behaviour.** A difference from the native Iterator helpers is not a bug by itself.

Where things are:

- `Yielded.ts`: the runner's entry: it reads the options, starts every operator up to its first `yield`, and decides between a sync and an async pipeline.
- `overloads.ts`: the typed signatures, for up to 30 operators. Its header says why they are overloads and why the longest comes first.
- `types.ts`: the public types of the source, the options and the pipeline with its resolvers.
- `runner/`: the protocol, the loop in its sync and async form (`pipeline.ts`), an operator as the loop reads it (`step.ts`), what counts as a source and as a `signal` (`source.ts`), and what `Yielded(…)` returns (`result.ts`).
- `operators/`, `resolvers/`: one generator per operator, and the resolvers grouped by what they do.

Rules:

- Operators are lazy: nothing runs until the pipeline is read. An operator that has to hold items back, such as `dropLast`, says so in its JSDoc.
- Stopping early (`take`, `takeWhile`, `first`, `find`, `some`, `every`, an error, an abort) closes the source: its generator's `finally` blocks run.
- Errors thrown by a callback or a source, and rejections at `Yielded.await()`, reach the caller from the resolver, and no rejection is left unhandled.
- Invalid arguments throw a `RangeError` or `TypeError` with a message that names the method and the value. An operator checks its arguments before its first `yield`, so they throw when `Yielded(…)` is called.

## Code style

- **Functional by default.** Prefer small composable functions and closures to classes, imperative state machines or a check added for one bug.
- **Each thing is done in one place.** Before adding logic, check that no other layer already does it. Sync and async are told apart once, in `run`, and each has its own pipeline in `runner/pipeline.ts` and its own half of `runner/resolve.ts`: operators and resolvers never branch on it.
- **The same thing has the same name.** `signal` is the user's `AbortSignal`, `parallelCount` the number of awaits in flight, `source` only the pipeline's source, `iterator` that source opened, `step` an operator as the runner reads it.
- **No inline empty functions.** Catch a rejection that has nowhere to go with `ignoreError` (`utils/ignoreError.ts`), not `() => {}`.

## Runtimes

Code must run on the oldest runtimes the library supports: Node.js 22 (`engines`) and Chrome/Edge 122, Firefox 131 and Safari 18.4. They all have the native `Iterator` object, which a sync pipeline extends. The bundle's syntax is ES2022 (`tsdown.config.ts`). A built-in newer than these runtimes needs the user's OK, since it raises the supported versions, which is a breaking change.

## Docs

The [README](../README.md) is the reference: every operator and resolver has a line in its tables, and the sections before them explain what many share (laziness, `Yielded.await()`, `Yielded.parallel`, the `signal` option, errors). The JSDoc on a function summarises it.

- A behaviour change updates the README in the same PR, and the JSDoc too if what it says changes.
- Every example shows the real output, as `// => <value>` on the line after it. Run each example before committing it.
- When code and docs disagree, find out which one is intended before changing either. If the code is wrong, that's a bug ticket.
