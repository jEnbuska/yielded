# The library's code

Rules for `src/`, on top of the root [CLAUDE.md](../CLAUDE.md).

## Public API

- The public API is exactly what [`index.ts`](index.ts) exports: the `Yielded` function, with the operators as its properties, and the `IYielded`, `ICreateOperator`, `IYieldedOperator`, `IYieldedHandleNext`, `IYieldedSource` and `IYieldedOptions` types. Anything else in `src/` is internal and may change freely.
- A change to the public API's behaviour or types is a breaking change unless it only adds something or fixes a behaviour that contradicts the docs. Breaking changes need the user's OK. The version number is the user's, in the release PR.

## The runner

`Yielded(source, …operators, options?)` is a runner (#421). The maintainer decided its shape, and a change that goes against one of these needs their OK:

- **Every operator is a sync generator** (`operators/<name>.ts`) that yields one of four messages (`runner/protocol.ts`): `READ` an item, `WRITE` one to the next operator, `TAP` what a callback returned, `RESOLVE` a `Promise`. The protocol is meant to stay this simple and still do all that operators and the pipeline need: a new message or field needs the maintainer's OK.
- **An operator has three levels** (the maintainer's shape), named after it, as `take`, `createTake` and `runTake`. `take(count)` checks its arguments, so they throw where they are written. `createTake(options)` runs once for each `Yielded(…)`, or once for a block, and holds what the operator remembers, so an operator kept in a variable starts from the beginning every time. `runTake` is the generator, a plain `function*` with none inside, which runs once for each copy. The copies in a `concurrent` share what `createTake` holds, so change that in one go, never across a `yield`: another copy can run in between. The first `.next()` of each generator is called at the start, so what an operator checks before its first `yield` throws when `Yielded(…)` is called.
- **The output is always a `Promise`.** There is one pipeline, an async one, over sync and async sources alike, and no sync counterpart of anything. The library is for async work.
- **Only `Yielded.resolve(operator)` awaits an item.** It wraps one operator and turns its `TAP`s and `WRITE`s of a `Promise` into `RESOLVE`s. Without it a `Promise` is an item, or an answer, like any other. So an operator whose callback gives an answer passes it through `TAP` (`filter`, `takeWhile`, `batch`, `tap`), and never branches on `Promise`s itself. A resolver's callback is never awaited.
- **The end of the source is a `return()` at the operator's `READ`.** Its `finally` block is where it yields what it holds. Everything an operator gives, it yields: returning only finishes it. A failure, an abort included, is thrown at its `yield` instead, so an operator made of others can tell the two apart. One that holds something while it calls a callback drops that in a `catch` first, or `finally` would give it before the callback's error (`batch`).
- **To the runner there is a source, the options, and operators.** `Yielded.concurrent(count, …)` is an operator like any other, a generator in the same protocol, and `run` never looks inside it or treats it apart.
- **The runner is two simple `while` loops at the top level, in `run`** (`Yielded.ts`), over the generators themselves: the inner one stays at an operator while that only wants an answer (TAP, RESOLVE), and the outer one moves. One value is in the pipeline at a time: the loop gives `input`, an item or the end, to the operator at `index`, and the message it gets back says where to go next. It moves one operator at a time and never skips one. It starts at the last one, and a READ sends it back to the one before, down to the source, and a WRITE forward, so it pulls: an operator that wants nothing, such as `take(0)`, never reads the source. Nothing stands between the loop and what it reads: no object, iterator or stage around an operator, the source or the finished pipeline.
- **The loop checks the signal itself**, with `signal.throwIfAborted()`, at every step. The loop in `concurrent` checks it the same way, so no callback is called after an abort. What `run` awaits goes through `orAbort`, which an abort interrupts at once. A pipeline has one listener for that, added once when it is made and removed when it ends: the loop awaits one thing at a time, so it rejects whatever that is. Nothing waits for the source to close after an abort, because one in the middle of a read may never do so. Without the `signal` option a pipeline has a signal of its own that nothing aborts.
- **Anything can run in `Yielded.concurrent(count, …)`** (`operators/concurrent.ts`), and it's up to the user not to put in it what gives a surprising result there (the maintainer's decision). It runs up to `count` copies of its operators, each with one item at a time, and starts a copy only when the others are all waiting or finished. It asks the runner for the first of these that it can: WRITE while an item is ready, READ while fewer than `count` items are in work, and else RESOLVE, with a Promise that resolves once less is in work. It awaits its own operators' RESOLVEs itself, so the runner never sees them. The copies share what an operator remembers, so `take(2)` gives 2 items and an `index` counts all of them, but in the order the items get there. No operator gets special handling for that. It is never flattened into the operators around it.
- **The time an item takes in the runner itself doesn't matter** (the maintainer's decision): keep the code simple rather than fast. The work is in what is awaited.
- **A resolver is an async function over the pipeline** (`resolvers/*.ts`), which reads it with `for await`. Leaving that loop early closes the source.
- **The same operators and resolvers as before the runner, not the same behaviour.** A difference from the native Iterator helpers is not a bug by itself.

Where things are:

- `Yielded.ts`: the runner, with its loop, and the list of operators.
- `overloads.ts`: the typed signatures, for up to 30 operators. Its header says why they are overloads and why the longest comes first.
- `types.ts`: the public types of the source, the options and the pipeline with its resolvers.
- `runner/`: the protocol, with how an operator is stopped (`protocol.ts`), how the operators are started (`start.ts`), what counts as a source and as a `signal`, and how a source is read and closed (`source.ts`), how an abort interrupts what is awaited (`abort.ts`), and what `Yielded(…)` returns (`result.ts`).
- `operators/`, `resolvers/`: one generator per operator, and the resolvers grouped by what they do.

Rules:

- Operators are lazy: nothing runs until the pipeline is read. An operator that has to hold items back, such as `dropLast`, says so in its JSDoc.
- Stopping early (`take`, `takeWhile`, `first`, `find`, `some`, `every`, an error, an abort) closes the source: its generator's `finally` blocks run.
- Errors thrown by a callback or a source, and rejections in a `Yielded.resolve(…)`, reach the caller from the resolver, and no rejection is left unhandled.
- Invalid arguments throw a `RangeError` or `TypeError` with a message that names the method and the value. An operator checks its arguments in its outer function, so they throw where they are written.

## Code style

- **Functional by default.** Prefer small composable functions and closures to classes, imperative state machines or a check added for one bug.
- **Each thing is done in one place.** Before adding logic, check that no other layer already does it. Only the loop knows whether the source is sync or async: operators and resolvers never branch on it.
- **The same thing has the same name.** `signal` is the user's `AbortSignal`, `concurrentCount` the number of awaits in flight, `source` only the pipeline's source, `iterator` that source opened, `generator` an operator that was started.
- **No inline empty functions.** Catch a rejection that has nowhere to go with `ignoreError` (`utils/ignoreError.ts`), not `() => {}`.

## Runtimes

Code must run on the oldest runtimes the library supports: Node.js 22 (`engines`) and Chrome/Edge 122, Firefox 131 and Safari 18.4. They all have the native `Iterator` object, which `flatMap` uses. The bundle's syntax is ES2022 (`tsdown.config.ts`). A built-in newer than these runtimes needs the user's OK, since it raises the supported versions, which is a breaking change.

## Docs

The [README](../README.md) is the reference: every operator and resolver has a line in its tables, and the sections before them explain what many share (laziness, `Yielded.resolve`, `Yielded.concurrent`, the `signal` option, errors). The JSDoc on a function summarises it.

- A behaviour change updates the README in the same PR, and the JSDoc too if what it says changes.
- Every example shows the real output, as `// => <value>` on the line after it. Run each example before committing it.
- When code and docs disagree, find out which one is intended before changing either. If the code is wrong, that's a bug ticket.
