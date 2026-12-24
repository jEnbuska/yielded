# The library's code

Rules for `src/`, on top of the root [CLAUDE.md](../CLAUDE.md).

## Public API

- The public API is exactly what [`index.ts`](index.ts) exports: the `Yielded` function, with the operators as its properties, and the `IYielded` (the function's own type), `IYieldedPipeline` (what it returns), `ICreateOperator`, `IYieldedOperator`, `IYieldedResult`, `IYieldedSource`, `IYieldedOptions`, `IYieldedConcurrent` and `IYieldedOrder` types. Anything else in `src/` is internal and may change freely.
- A change to the public API's behaviour or types is a breaking change unless it only adds something or fixes a behaviour that contradicts the docs. Breaking changes need the user's OK. The version number is the user's, in the release PR.

## How a pipeline runs

Take `Yielded([1, 2, 3], Yielded.map(double), Yielded.take(2), { concurrent: 2 }).toArray()`:

1. **At the call** (`pipeline/createPipeline.ts`): the source is checked, the arguments are split into operators and options (`splitYieldedArgs`, which also writes out every `compose`), each operator's function is called and its generators are made, none of them started (`createGeneratorLanes`: `map` gets 2 copies, and `take` says `maxConcurrent: 1` and gets 1), and the source is opened. What is wrong with an argument throws here. Nothing is read.
2. **At the first read** (`pipeline/createPipelineGenerator.ts`, an async generator): every generator gets a `PipelineJob` in the matrix `jobs[step][copy]`, the last operator first and the source last: `[[take], [map, map], [source]]`. Each is started up to its first `yield`, and the source's first item is read.
3. **Each time round its loop** the pipeline does one thing: it throws if it is stopped, takes out a job that is done and closes what is above it, lets a free runner do the first thing it can, or waits for a call to answer.
4. **A runner** (`runners/`, one for each order) is a plain function over the matrix. One call gives the reader an item, moves an item one step down, reads the source or tells the top step the end, and says which it did.
5. **An operator's generator** (`operators/`) yields `READ` to get an item and `WRITE` to give one, and awaits its callback itself. The pipeline knows a generator by what it said last, `job.result`.
6. **When it ends**, however it ends, the loop's `finally` block closes every generator, from the reader's end up to the source, and the pipeline answers after that. Only the caller's abort waits for nothing.
7. **A resolver** (`resolvers/`) is an async function that reads the pipeline with `for await`.

## Where things are

- `Yielded.ts`: the `Yielded` function, with the list of operators.
- `overloads.ts`: the typed signatures, for up to 30 operators. Its header says why they are overloads and why the longest comes first. Its lines are very long: search it, don't read it whole.
- `types.ts`: the public types of the source, the options and the pipeline with its resolvers.
- `protocol.ts`: what an operator is, and the two messages its generator yields.
- `pipeline/`: starting a pipeline, the loop, the jobs, closing, errors and aborts. Its rules are in [`pipeline/CLAUDE.md`](pipeline/CLAUDE.md).
- `runners/`: one runner for each order, and the one for a count of 1. Its rules are in [`runners/CLAUDE.md`](runners/CLAUDE.md).
- `operators/`: one file per operator, and `compose`. Writing one is in [`operators/CLAUDE.md`](operators/CLAUDE.md).
- `resolvers/`: the resolvers, grouped by what they do. Writing one is in [`resolvers/CLAUDE.md`](resolvers/CLAUDE.md).
- `utils/`: what more than one folder uses, and nothing of the pipeline's own: arrays that aren't empty (`array.ts`), error messages and `ignoreError` (`error.ts`), and telling, opening and closing an iterator (`iterable.ts`).

Claude Code loads a folder's `CLAUDE.md` when it reads a file there. Read the folder's guide before changing a file in it, and `pipeline/CLAUDE.md` before changing anything about closing, errors or aborts, wherever the change is.

## What holds everywhere

`Yielded(source, …operators, options?)` is a runner (#421). The maintainer decided its shape, and a change that goes against one of these needs their OK:

- **The output is always a `Promise`.** There is one pipeline, an async one, over sync and async sources alike, and no sync counterpart of anything. The library is for async work.
- **The runner is functions over shared data** (the maintainer, 2026-12-19: "We have a lot of different objects that have callbacks and internal logic and methods but the design should be functional"). The data is `jobs`, a matrix of `PipelineJob`, the one class (the maintainer's shape): it holds a generator and what that said last, and its static methods are what the runners ask about a job. What runs a pipeline is functions over that matrix: `createJobLanes`, the four runners (`runOneAtATime`, `runOnePerStep`, `runUnordered`, `runManyPerStep`) and `createPipelineGenerator`. `PipelineJob` stays thin (the maintainer, 2026-12-23: "Avoid adding logic to PipelineJob I believe we can make it simple", "dont make it OO"). Don't add another object with methods, a closure that keeps state, or a callback handed from one part to another. Don't name a type that only wraps a simple one (the maintainer, 2026-12-19: "we have a lot of wrapper types around simple types. That makes code more hard to understand"): write `IteratorResult<unknown, undefined>` or `IYieldedOperator<any>` where it is used, and give a type a name only when it has a shape of its own.
- **The time an item takes in the runner itself doesn't matter** (the maintainer's decision): keep the code simple rather than fast. The work is in what is awaited.
- **The same operators and resolvers as before the runner, not the same behaviour.** A difference from the native Iterator helpers is not a bug by itself.
- **The maintainer's decisions on counts and orders are in [`docs/concurrency-decisions.md`](../docs/concurrency-decisions.md)**, each with its code and a timeline, and what is still open. Read it before changing how a pipeline runs, and add a new decision to it, with what it contradicts.

Rules:

- Operators are lazy: nothing runs until the pipeline is read. An operator that has to hold items back, such as `dropLast`, says so in its JSDoc.
- Stopping early (`take`, `takeWhile`, `first`, `find`, `some`, `every`, an error, an abort) closes the source: its generator's `finally` blocks run.
- Errors thrown by a callback or a source, and rejections of a `Promise` either gives, reach the caller from the resolver, and no rejection is left unhandled.
- Invalid arguments throw a `RangeError` or `TypeError` with a message that names the method and the value. An operator checks its arguments in its outer function, so they throw where they are written. A check of what the types already forbid belongs there and on `Yielded`'s own arguments (`assertIsSource`, `assertIsOperator`, `assertIsAbortSignal`), and nowhere inside `createPipeline` or the runner (the maintainer, 2026-12-21: "The type error on operators are ok", "but not in createPipeline").

## Checking a change

- **The tests come first** (the maintainer, 2026-12-18: "The most important thing first that Yielded works correctly… verify it through tests"). `pnpm test` runs every operator and resolver through all four runners. After a change to `pipeline/` or `runners/`, run `pnpm test:perf` too: it has the random pipelines.
- **Native decides what is a bug, one item at a time.** Before calling a behaviour a bug, write the same thing natively and compare: `for await` over the source, async generators that read each other in a `while` loop, or `Iterator.from(…)` and its helpers. A difference with one item at a time is a bug unless a decision says otherwise; with a `concurrent` above 1 there is nothing native to compare with, and the decisions say what holds. Put the native version in the test, beside the pipeline: the groups titled "as natively" and "beside for await" in `tests/runner.test.ts` are written that way.
- **A fix follows what the language does, and takes code away where it can**: a rule of our own that the native behaviour makes unnecessary is removed, not patched.
- **A change to a type** is checked in `tests/types.test.ts`, and by `pnpm build`, which runs Are The Types Wrong on the result.
- **Measure before writing a number or an output down.** Every timeline in the decisions and every `// =>` in the README was run.

## Code style

- **A file that exports a class is named after it**, with its capital: `pipeline/PipelineJob.ts`, as `Yielded.ts` is. Files of functions are in lower camel case.
- **Functional by default.** Prefer small composable functions and closures to classes, imperative state machines or a check added for one bug.
- **Each thing is done in one place.** Before adding logic, check that no other layer already does it. Only the loop knows whether the source is sync or async: operators and resolvers never branch on it.
- **The same thing has the same name.** `signal` is the user's `AbortSignal`, `source` only the pipeline's source, `iterator` that source opened, `generator` an operator that was started.
- **A function that throws unless something holds is named `assertIs…` and typed as an assertion**: `assertIsSource(source): asserts source is IYieldedSource`, not `checkSource(…): void`. One that gives the value back is named `as…`: `asCount`, `asWriteResult`.
- **No inline empty functions.** Catch a rejection that has nowhere to go with `ignoreError` (`utils/error.ts`), not `() => {}`.

## Runtimes

Code must run on the oldest runtimes the library supports: Node.js 22 (`engines`) and Chrome/Edge 122, Firefox 131 and Safari 18.4. They all have the native `Iterator` object and `Promise.withResolvers`, which the library calls directly. The bundle's syntax is ES2022 (`tsdown.config.ts`). A built-in newer than these runtimes needs the user's OK, since it raises the supported versions, which is a breaking change.

## Docs

The [README](../README.md) is the reference: every operator and resolver has a line in its tables, and the sections before them explain what many share (laziness, awaiting, `Yielded.compose`, the `signal` option, errors). The JSDoc on a function summarises it.

- A behaviour change updates the README in the same PR, and the JSDoc too if what it says changes.
- The JSDoc a user sees in an editor is in four places, and each has an `@example` with its real output: on the operator's own function (`operators/<name>.ts`), on each resolver in `IYieldedPipeline` (`types.ts`, not on the function in `resolvers/`), on the first signature of `IYieldedCompose` (`overloads.ts`, which an editor shows for every one of them) and on the `Yielded` constant (`Yielded.ts`). The one-liners in `yieldedOperators` are what completion shows after `Yielded.`.
- To see what a user gets, run `pnpm build` and read `dist/index.d.ts`: the JSDoc is published in it, and it is what an editor and a user's AI assistant read.
- Every example shows the real output, as `// => <value>` on the line after it. Run each example before committing it.
- When code and docs disagree, find out which one is intended before changing either. If the code is wrong, that's a bug ticket.
