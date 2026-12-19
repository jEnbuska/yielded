# The library's code

Rules for `src/`, on top of the root [CLAUDE.md](../CLAUDE.md).

## Public API

- The public API is exactly what [`index.ts`](index.ts) exports: the `Yielded` function, with the operators as its properties, and the `IYielded` (the function's own type), `IYieldedPipeline` (what it returns), `ICreateOperator`, `IYieldedOperator`, `IYieldedHandleNext`, `IYieldedSource`, `IYieldedOptions`, `IYieldedComposeOptions`, `IYieldedConcurrent` and `IYieldedOrder` types. Anything else in `src/` is internal and may change freely.
- A change to the public API's behaviour or types is a breaking change unless it only adds something or fixes a behaviour that contradicts the docs. Breaking changes need the user's OK. The version number is the user's, in the release PR.

## The runner

`Yielded(source, …operators, options?)` is a runner (#421). The maintainer decided its shape, and a change that goes against one of these needs their OK:

- **Every operator is an async generator** (`operators/<name>.ts`) that yields one of two messages (`runner/protocol.ts`): `READ` an item, or `WRITE` one to the next operator. It awaits what its callbacks return itself (the maintainer's decision of 2026-12-19, which replaced the sync generators and their `RESOLVE` message). The protocol is meant to stay this simple and still do all that operators and the pipeline need: a new message or field needs the maintainer's OK.
- **An operator has three levels** (the maintainer's shape), named after it, as `take`, `createTake` and `runTake`. `take(count)` checks its arguments, so they throw where they are written. `createTake(options)` runs once for each `Yielded(…)`, or once for a block, and holds what the operator remembers, so an operator kept in a variable starts from the beginning every time. `runTake` is the generator, a plain `async function*` with none inside, which runs once for each copy. The copies of an operator share what `createTake` holds, so change that in one go, never across a `yield` or an `await`: another copy can run in between. A generator is started at the first read, and what it throws comes as a rejection, so what has to throw when `Yielded(…)` is called is checked in the first two levels (`assertIsOnePerStep` in `createBatch`).
- **A copy that returns by itself ends the operator**, as its one generator does with one item at a time: its copies that wait for an item are closed, what is before it is closed, and those that have an item go on (`crews/line.ts`, and between the runners of `crews/pool.ts`). After the end of the source each copy returns in its turn instead. So an operator decides about an item when it comes, never before it reads: `take` counts on arrival, or a copy that returns would leave another one waiting for an item it needs.
- **An operator is told the order it runs in**, in the options its second level gets, `({ signal, order, concurrent })`. With one item at a time that's `"one-per-step"`, and everything inside an `"unordered"` crew is `"unordered"`, because each of its runners has its own copy of what is in it. An operator that needs its items one at a time, because its callback or its answer depends on the items before, refuses the other orders there with `assertIsOnePerStep` (`batch`, `takeWhile`), so `Yielded(…)` throws at once. The runner has no special case for such an operator.
- **A count of 1 takes no order but `"one-per-step"`** (`toCountAndOrder`): `[1, "unordered"]` would say something that isn't so, so it's a `RangeError`, not ignored.
- **The output is always a `Promise`.** There is one pipeline, an async one, over sync and async sources alike, and no sync counterpart of anything. The library is for async work.
- **No operator is given a `Promise`** (the maintainer's decision of 2026-12-18). An operator awaits what its callback returns (`map`, `filter`, `tap`, `mapPairwise`, and `flatMap` for what its mapper returns). A `Promise` an operator `WRITE`s all the same, as `flat` and `flatMap` do for an item that is one, is awaited before the next one reads it (`runner/copy.ts`), and so is one among the source's items (`runner/source.ts`). The predicates of `takeWhile` and `batch` are typed `=> boolean` and not awaited, and a resolver's callback is never awaited and its type refuses a `Promise` (`INotPromise` in `types.ts`): the maintainer's decisions of 2026-12-18.
- **Nothing comes between a callback's answer and what the operator does with it** (the maintainer's decision of 2026-12-18): both are in its generator, in one call that a runner awaits, so no other work can be looked for in between.
- **The end of the source is a `return()` at the operator's `READ`.** Its `finally` block is where it yields what it holds. Everything an operator gives, it yields: returning only finishes it. A failure, an abort included, is thrown at its `yield` instead, so an operator can tell the two apart. One that holds something while it calls a callback drops that in a `catch` first, or `finally` would give it before the callback's error (`batch`). An async generator takes a `return()` or a `throw()` only at a `yield`: one in the middle of a callback is closed once that has answered, and nobody waits for it (`close` and `fail` in `runner/protocol.ts`).
- **A copy** (`runner/copy.ts`) is an operator's generator with what it is doing: running a call that hasn't answered, free for an item, holding an item, failed or done. Every call of the generator goes through it, and it tells its crew each time one has answered. A copy that was closed says nothing more, whatever its generator still answers.
- **A runner** is one of a line's `concurrent` (`crews/line.ts`). Giving a copy an item is a call a runner makes and awaits, one at a time, and `calling` has who is in which. Starting a copy, and letting it go on once its item is taken, is nobody's call: the built-in operators call a callback only with an item they just read.
- **A crew** (`crews/crew.ts`) takes items through the operators, with up to `concurrent` runners, in an order. `getCrew(order)` gives what creates it, one of two:
  - a **line** (`crews/line.ts`), for `"many-per-step"` and `"one-per-step"`: the items go from operator to operator, and none overtakes another. Each operator has a copy for each item it holds. `stations` is what its runners share: the copies, what they hold and who is in a call of which. A runner looks for work in it from the last operator to the first. The line's own calls never exceed `concurrent`, and while a block in it holds an item the last idle runner stays with it. The rules are the maintainer's traces, in [`docs/concurrency-decisions.md`](../docs/concurrency-decisions.md) (decision 11), and `tests/traces.test.ts` has them call by call: change neither without the other. One runner is a line of one, by the same rules;
  - a **pool** (`crews/pool.ts`), for the order `"unordered"`: up to `concurrent` runners, each a line of one with its own copies, which don't wait for each other.
- **A pipeline and a `Yielded.compose(…)` each have a crew, the same kind** (the maintainer's decision: `Yielded` does this work itself, and doesn't hand it to a hidden `compose`). The pipeline (`runner/pipeline.ts`) gives its crew the source's items and its reader the crew's. A block (`crews/block.ts`) is a crew that is an operator to the line it is in. A pipeline without `concurrent` has a crew of one runner. `concurrent` is a count, or `[count, order]`: an order can't be given without a count (the maintainer's decision), because all but one do nothing with one item at a time. A count alone has the order `"many-per-step"` (the maintainer's decision), so that `concurrent` alone changes how soon the items come, not which or in what order. A composed operator with a count above 1 throws a `TypeError` where one runner runs it (`operators/compose.ts`): that runner stays with it while it has an item, so it would never have two.
- **A crew begins an item only when it's needed.** The item it gave stays its own until whoever has it asks for the next (`take`), so with one item at a time nothing is read ahead. With more, it works ahead by up to `concurrent` items.
- **The source is closed as soon as no more items are needed** (`onEnough`), before any later callback runs: with one item at a time when an operator returns, and in a line when all copies of one have. In a pool it is closed when all of its runners are done, since one that has enough says nothing about the others.
- **The work furthest down goes on first** (the maintainer's decision), in each crew: a line does all that can be done, from its last operator to its first, each time something in it has changed (`goOn` in `crews/line.ts`), and then tells whoever has it (`onReady`). It does so in a microtask, so that calls that answer at the same time are known together. Between a crew and a block in it there is no such order: each goes on by itself, and what answers at the same moment in both goes on in the order the `Promise`s settle. The pipeline reads the source whenever its crew takes an item.
- **A block is not a generator.** It takes items while it has others, which a generator that reads one at a time can't. `Yielded.compose(…)` gives an operator that carries what creates its crew (`asBlock` in `crews/block.ts`), and the line it is in keeps that crew at its station in place of copies. Neither is for custom operators, so neither is in the README. It works the same inside another block.
- **An item of the source that comes is kept until the crew takes it** (`arrived`, in the pipeline). The runner that was idle when it was asked for can be busy with something else by then.
- **With every order but `"unordered"` the result is the same as with one item at a time**, errors included. `tests/stress/random-orders.test.ts` checks that on random pipelines, with composed operators anywhere in them and inside each other, and that every mix of orders gives the same items: run it after any change to a crew, a runner or a copy.
- **The maintainer's decisions on counts and orders are in [`docs/concurrency-decisions.md`](../docs/concurrency-decisions.md)**, each with its code and a timeline, and what is still open. Read it before changing how a crew runs, and add a new decision to it, with what it contradicts.
- **No callback is called after an abort.** The pipeline rejects at once and fails its crew, which closes every copy. A callback that is running is left to finish, and its operator is thrown at at its next `yield`, so it calls nothing more. Nothing waits for the source to close after an abort, because a source in the middle of a read may never do so. Without the `signal` option a pipeline has a signal of its own that nothing aborts.
- **Anything can run in a block**, and it's up to the user not to put in it what gives a surprising result there (the maintainer's decision). The copies share what an operator remembers, so `take(2)` gives 2 items and an `index` counts all of them, in the order the items get there. No operator gets special handling for that.
- **The time an item takes in the runner itself doesn't matter** (the maintainer's decision): keep the code simple rather than fast. The work is in what is awaited.
- **A resolver is an async function over the pipeline** (`resolvers/*.ts`), which reads it with `for await`. Leaving that loop early closes the source.
- **The same operators and resolvers as before the runner, not the same behaviour.** A difference from the native Iterator helpers is not a bug by itself.

Where things are:

- `Yielded.ts`: the `Yielded` function, with the list of operators.
- `overloads.ts`: the typed signatures, for up to 30 operators. Its header says why they are overloads and why the longest comes first.
- `types.ts`: the public types of the source, the options and the pipeline with its resolvers.
- `runner/`: the pipeline, with its source, its signal and its reader (`pipeline.ts`), the protocol (`protocol.ts`), a copy of an operator (`copy.ts`), which arguments are the options, and what they are when they aren't given (`options.ts`), what counts as a source and as a `signal`, and how a source is read and closed (`source.ts`), and what `Yielded(…)` returns (`result.ts`).
- `crews/`: what takes the items through the operators (`crew.ts`, with `line.ts` and `pool.ts`), and a crew as an operator (`block.ts`).
- `operators/`, `resolvers/`: one generator per operator, and the resolvers grouped by what they do.

Rules:

- Operators are lazy: nothing runs until the pipeline is read. An operator that has to hold items back, such as `dropLast`, says so in its JSDoc.
- Stopping early (`take`, `takeWhile`, `first`, `find`, `some`, `every`, an error, an abort) closes the source: its generator's `finally` blocks run.
- Errors thrown by a callback or a source, and rejections of a `Promise` either gives, reach the caller from the resolver, and no rejection is left unhandled.
- Invalid arguments throw a `RangeError` or `TypeError` with a message that names the method and the value. An operator checks its arguments in its outer function, so they throw where they are written.

## Code style

- **Functional by default.** Prefer small composable functions and closures to classes, imperative state machines or a check added for one bug.
- **Each thing is done in one place.** Before adding logic, check that no other layer already does it. Only the loop knows whether the source is sync or async: operators and resolvers never branch on it.
- **The same thing has the same name.** `signal` is the user's `AbortSignal`, `source` only the pipeline's source, `iterator` that source opened, `generator` an operator that was started.
- **A function that throws unless something holds is named `assertIs…` and typed as an assertion**: `assertIsOnePerStep(operator, order): asserts order is "one-per-step"`, not `assertOnePerStep(…): void`.
- **No inline empty functions.** Catch a rejection that has nowhere to go with `ignoreError` (`utils/ignoreError.ts`), not `() => {}`.

## Runtimes

Code must run on the oldest runtimes the library supports: Node.js 22 (`engines`) and Chrome/Edge 122, Firefox 131 and Safari 18.4. They all have the native `Iterator` object, which `flatMap` uses. The bundle's syntax is ES2022 (`tsdown.config.ts`). A built-in newer than these runtimes needs the user's OK, since it raises the supported versions, which is a breaking change.

## Docs

The [README](../README.md) is the reference: every operator and resolver has a line in its tables, and the sections before them explain what many share (laziness, awaiting, `Yielded.compose`, the `signal` option, errors). The JSDoc on a function summarises it.

- A behaviour change updates the README in the same PR, and the JSDoc too if what it says changes.
- Every example shows the real output, as `// => <value>` on the line after it. Run each example before committing it.
- When code and docs disagree, find out which one is intended before changing either. If the code is wrong, that's a bug ticket.
