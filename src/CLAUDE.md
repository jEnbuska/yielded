# The library's code

Rules for `src/`, on top of the root [CLAUDE.md](../CLAUDE.md).

## Public API

- The public API is exactly what [`index.ts`](index.ts) exports: the `Yielded` function, with the operators as its properties, and the `IYielded` (the function's own type), `IYieldedPipeline` (what it returns), `ICreateOperator`, `IYieldedOperator`, `IYieldedHandleNext`, `IYieldedSource`, `IYieldedOptions`, `IYieldedComposeOptions`, `IYieldedConcurrent` and `IYieldedOrder` types. Anything else in `src/` is internal and may change freely.
- A change to the public API's behaviour or types is a breaking change unless it only adds something or fixes a behaviour that contradicts the docs. Breaking changes need the user's OK. The version number is the user's, in the release PR.

## The runner

`Yielded(source, …operators, options?)` is a runner (#421). The maintainer decided its shape, and a change that goes against one of these needs their OK:

- **Every operator is a sync generator** (`operators/<name>.ts`) that yields one of four messages (`runner/protocol.ts`): `READ` an item, `WRITE` one to the next operator, `TAP` what a callback returned, `RESOLVE` a `Promise`. The protocol is meant to stay this simple and still do all that operators and the pipeline need: a new message or field needs the maintainer's OK.
- **An operator has three levels** (the maintainer's shape), named after it, as `take`, `createTake` and `runTake`. `take(count)` checks its arguments, so they throw where they are written. `createTake(options)` runs once for each `Yielded(…)`, and holds what the operator remembers, so an operator kept in a variable starts from the beginning every time. `runTake` is the generator, a plain `function*` with none inside, which runs once for each copy. The copies of a concurrent part share what `createTake` holds, so change that in one go, never across a `yield`: another copy can run in between. The first `.next()` of each generator is called at the start, so what an operator checks before its first `yield` throws when `Yielded(…)` is called.
- **A copy that returns by itself ends the operator**, as its one generator does with one item at a time: its copies that wait for an item are closed, what is before it is closed, and those that have an item go on (`crews/line.ts`, and the runners in `crews/pool.ts`). After the end of the source each copy returns in its turn instead. So an operator decides about an item when it comes, never before it reads: `take` counts on arrival, or a copy that returns would leave another one waiting for an item it needs.
- **An operator is told the order it runs in**, in the options its second level gets, `({ signal, order })`: the order of its own part, which is `"one-per-step"` with one item at a time. What is around a composed operator doesn't change it, because a part is never copied. An operator that needs its items one at a time, because its callback or its answer depends on the items before, refuses the other orders there with `assertIsOnePerStep` (`batch`, `takeWhile`), so `Yielded(…)` throws at once. The runner has no special case for such an operator.
- **A count of 1 takes no order but `"one-per-step"`** (`toCountAndOrder`): `[1, "unordered"]` would say something that isn't so, so it's a `RangeError`, not ignored.
- **The output is always a `Promise`.** There is one pipeline, an async one, over sync and async sources alike, and no sync counterpart of anything. The library is for async work.
- **Only `Yielded.resolve(operator)` awaits an item.** It wraps one operator and turns its `TAP`s and `WRITE`s of a `Promise` into `RESOLVE`s. Without it a `Promise` is an item, or an answer, like any other. So an operator whose callback gives an answer passes it through `TAP` (`filter`, `takeWhile`, `batch`, `tap`), and never branches on `Promise`s itself. A resolver's callback is never awaited.
- **The end of the source is a `return()` at the operator's `READ`.** Its `finally` block is where it yields what it holds. Everything an operator gives, it yields: returning only finishes it. A failure, an abort included, is thrown at its `yield` instead, so an operator made of others can tell the two apart. One that holds something while it calls a callback drops that in a `catch` first, or `finally` would give it before the callback's error (`batch`).
- **A copy** (`runner/copy.ts`) is an operator's generator with what it is doing: paused, ready, waiting for an item, awaiting an answer, holding an item, failed or done. Everything that runs operators is made of copies, and reads their state.
- **A runner** (`runner/runner.ts`) takes items through one copy of each operator, one item at a time. It pulls: an operator goes on only once the one after it wants an item, so one that wants nothing, such as `take(0)`, never reads the source.
- **A crew** (`crews/crew.ts`) takes items through the operators, up to `concurrent` at a time, in an order. With a count of 1 it is a single runner (`crews/solo.ts`), whatever the order. Otherwise it is one of two:
  - a **pool** (`crews/pool.ts`), for the order `"unordered"`: up to `concurrent` runners, each with one item, which don't wait for each other;
  - a **line** (`crews/line.ts`), for `"many-per-step"` and `"one-per-step"`: the items go from operator to operator, and none overtakes another.
- **A pipeline is a chain of parts** (`crews/parts.ts`, `crews/chain.ts`), as the maintainer asked on 2026-12-18. Its operators are split at each `Yielded.compose(…)`: those next to each other are a part, with a crew of their own, and a composed operator is the parts it is made of, with its own count and order, to any depth. So a composed operator has no generator and is never copied: it only says which operators share a crew. Each crew takes what the one before it gives, and the first takes the source's items. `Yielded` drives them all (the maintainer's decision: it does this work itself, and doesn't hand it to a hidden `compose`). `concurrent` is a count, or `[count, order]`: an order can't be given without a count (the maintainer's decision). A count alone has the order `"many-per-step"` (the maintainer's decision), so that `concurrent` alone changes how soon the items come, not which or in what order.
- **A count is for one part.** The operators of a pipeline before and after a composed one are two parts, each with the pipeline's count.
- **A composed operator can't be started by other code** (`createComposed` throws): only `Yielded`, `compose` and `resolve` take it. `resolve(compose(…))` is that composed operator with one more operator in it, which awaits what it gives.
- **An error of a part goes out after the items ahead of it**: the parts before it are failed at once, so nothing new begins, and those after it go on until they have nothing left.
- **A crew begins an item only when it's needed.** The item it gave stays its own until whoever has it asks for the next (`take`), so with one item at a time nothing is read ahead. With more, it works ahead by up to `concurrent` items.
- **The source is closed as soon as no more items are needed** (`onEnough`), before any later callback runs: when an operator returns by itself, in a runner, and in a line when all copies of one have. A part that has enough also closes the parts before it. At the end of the source every part gets the end, each runner of a pool for itself.
- **The work furthest down always goes on first** (the maintainer's decision), in a runner, in a crew and between the runners of a pool. Each gives its `nextTurn()`, what the operator furthest down can do, and only `takeTurns` in `runner/pipeline.ts` takes turns, one at a time. The source is read when there is no other turn. It relies on two things: whoever can go on says so at once (`onReady`), not through another `Promise`, and `takeTurns` starts in a microtask, so that what settled together is known together.
- **An item that comes is kept until somebody takes it** (`arrived` in the pipeline, `isGiven` in the chain). Whoever wanted it can be busy with something else by then.
- **With every order but `"unordered"` the result is the same as with one item at a time**, errors included. `tests/stress/random-orders.test.ts` checks that on random pipelines: run it after any change to a crew, a runner or a copy.
- **No callback is called after an abort**, because `takeTurns` checks the signal before each turn. The listener only asks for a turn. Nothing waits for the source to close after one, because a source in the middle of a read may never do so. Without the `signal` option a pipeline has a signal of its own that nothing aborts.
- **The copies of an operator share what it remembers**, so `take(2)` gives 2 items and an `index` counts all of them, in the order the items get there. It's up to the user not to put in an order what gives a surprising result there (the maintainer's decision), except `batch` and `takeWhile`, which refuse it (below).
- **The time an item takes in the runner itself doesn't matter** (the maintainer's decision): keep the code simple rather than fast. The work is in what is awaited.
- **A resolver is an async function over the pipeline** (`resolvers/*.ts`), which reads it with `for await`. Leaving that loop early closes the source.
- **The same operators and resolvers as before the runner, not the same behaviour.** A difference from the native Iterator helpers is not a bug by itself.

Where things are:

- `Yielded.ts`: the `Yielded` function, with the list of operators.
- `overloads.ts`: the typed signatures, for up to 30 operators. Its header says why they are overloads and why the longest comes first.
- `types.ts`: the public types of the source, the options and the pipeline with its resolvers.
- `runner/`: the pipeline, with its source, its signal and whose turn it is (`pipeline.ts`), the protocol (`protocol.ts`), a copy of an operator (`copy.ts`), what takes items through them (`runner.ts`), which arguments are the options, and what they are when they aren't given (`options.ts`), what counts as a source and as a `signal`, and how a source is read and closed (`source.ts`), and what `Yielded(…)` returns (`result.ts`).
- `crews/`: what takes several items through the operators at once (`crew.ts`, with `solo.ts`, `pool.ts` and `line.ts`), how a pipeline's operators are split into parts (`parts.ts`), and the crews of those parts one after another (`chain.ts`).
- `operators/`, `resolvers/`: one generator per operator, and the resolvers grouped by what they do.

Rules:

- Operators are lazy: nothing runs until the pipeline is read. An operator that has to hold items back, such as `dropLast`, says so in its JSDoc.
- Stopping early (`take`, `takeWhile`, `first`, `find`, `some`, `every`, an error, an abort) closes the source: its generator's `finally` blocks run.
- Errors thrown by a callback or a source, and rejections in a `Yielded.resolve(…)`, reach the caller from the resolver, and no rejection is left unhandled.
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

The [README](../README.md) is the reference: every operator and resolver has a line in its tables, and the sections before them explain what many share (laziness, `Yielded.resolve`, `Yielded.compose`, the `signal` option, errors). The JSDoc on a function summarises it.

- A behaviour change updates the README in the same PR, and the JSDoc too if what it says changes.
- Every example shows the real output, as `// => <value>` on the line after it. Run each example before committing it.
- When code and docs disagree, find out which one is intended before changing either. If the code is wrong, that's a bug ticket.
