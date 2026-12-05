# How the async and parallel flows stop

The design from [#314](https://github.com/jEnbuska/yielded/issues/314): one way for a pipeline to stop, built from a few small functions. It replaces the checks that each stop bug added where a stop didn't reach (the mapping is at the end).

**Status:** a design; none of it is implemented yet. [#314's prototype PR](https://github.com/jEnbuska/yielded/pull/316), which is never merged, implements phase 1 to prove it. The implementation tickets follow this page, and update it as they land.

The user-facing rules don't change: one signal per pipeline, the resolver rejects with the signal's `reason` at once, errors after the stop are ignored, and stopping closes the source ([`docs/topics/stopping-early.md`](../docs/topics/stopping-early.md), [`abort-signals.md`](../docs/topics/abort-signals.md), [`errors.md`](../docs/topics/errors.md)).

## The model

**A pipeline is a chain of steps, each reading the step before it. Returning a step returns it and every step before it, at once.** That's the only way anything stops.

The maintainer's idea (from #295's session): "return should take affect immidiatelly if you would pass the Yielded it self to the as the generator insteadof yielded.generator", and "Resolver should be able to call the actual return method of yielded".

### Return takes effect at once

Every `AsyncYielded` and `ParallelYielded` has its step: the object the step after it reads, and whose `return()` its own `return()` is. Returning a step:

1. **Stops it at once.** No read of it starts afterwards, and a read already under way gives `done` when it ends: the item it brings is dropped, so no callback runs on it.
2. **Returns the step before it right away,** directly, not through its own generator. An `async function*` queues `return()` behind the `next()` it's running, which is why stops used to wait for the work under way (#269). Since every step returns the one before it the same way, the whole chain up to the source is stopped in the same synchronous call.
3. **Then closes its generator.** A step that's idle, suspended at a `yield` because the step after it hasn't asked for more, closes at once and runs its `finally` blocks. A step that's busy, running a callback, closes once that callback settles. A busy step no longer keeps the idle steps before it open.

`return()` settles once the idle steps have closed, and rejects with an error from closing them. It doesn't wait for busy steps.

### What returns a step

Every stop is one of these. Nothing else stops a pipeline.

| What happens                                                       | What's returned                | By                                                                            |
| ------------------------------------------------------------------ | ------------------------------ | ----------------------------------------------------------------------------- |
| The resolver settles, with a value or an error                     | The last step: the whole chain | The resolver (the run, below)                                                 |
| A `for await` over the pipeline ends (`break`, `return`, an error) | The whole chain                | The iteration (the run)                                                       |
| The signal aborts                                                  | The whole chain                | The run's one `abort` listener, which also rejects the run with the `reason`  |
| `first`, `find`, `some`, `every` know their result                 | The whole chain                | The resolver, before it resolves, so an error from closing reaches the caller |
| `take` or `takeWhile` is done                                      | The steps before it            | The async flow: its loop ends. The parallel flow: `step.stop()`               |
| A parallel step's callback throws                                  | The steps before it            | Its `ParallelGenerator`, as it fails                                          |
| The user calls `return()` on the pipeline                          | That step and the ones before  | The user                                                                      |

### Errors travel down, stops travel up

An error doesn't stop the pipeline where it's thrown. It reaches the step after it as a rejected read, and goes on down to the reader. Only the step that threw and the steps before it are returned, by the step that threw: a `for await` that throws returns what it reads, and a failed `ParallelGenerator` returns its input.

So a `lift` middleware after `awaited()` can still catch an error and keep yielding: the steps after the error weren't returned (#296's guard test, _a lift after awaited() that catches the error still yields_). The pipeline has ended only once its resolver settles or its `for await` ends.

### The run and the signal

A run is a resolver call, a `for await`, or a `next()` called by hand. It's the only thing that reads the signal, apart from `lift`, which hands it to its middleware:

- **At the start:** a signal that has already aborted returns the pipeline and rejects with its `reason`, before anything is read.
- **During the run:** one `abort` listener. At the abort it returns the pipeline, synchronously, and the run rejects with the `reason` at once. From then on the resolver's reads reject with the `reason`, so a resolver still running ends instead of taking the stop for the end of the items: a `toSorted` never sorts what it read before the abort. A `for await` races each read against the abort, so a read under way rejects at once.
- **At the end:** the listener is removed, and the pipeline returned.

The signal is given once, to `Yielded.from`, `awaited()` or `parallel()`, and read when the run starts, so one given to a later step still covers the steps before it.

### Checks only where a read can be under way

A step can be returned while a read of it is under way only after an abort, or when a `parallel()` reads its async steps ahead. A pipeline with neither is returned between reads, and every step was idle then, so its steps read each other's generators directly and pay nothing per item, as today. The step decides when its reading starts: the signal and `parallel()` may be given after it's built.

## The building blocks

Four small functions in `src/generators/step.ts`, and what an `onNext` call can ask of its parallel step. Each is a closure, not a class.

### `asyncStep(generator, before, pipeline)`

An async step as the step after it reads it.

- **Guarantees:** once it's returned, no read of it starts, and a read under way gives `done` (an error under way too: it comes after the stop). `return()` returns `before` at once, then `generator`: it waits for `generator` to close only if no read of it is under way. It returns once, and every later `return()` waits for the same close. `returned` says whether it has been returned.
- **Cost:** with the checks on, one `.then` and a counter per read. Without them, nothing: its `[Symbol.asyncIterator]()` gives `generator` itself.
- **Used for:** every `AsyncYielded`, the async step after `parallel()` (`awaited()`), and the step between two parallel segments (`parallel(m)` after `parallel(n)`). `ParallelGenerator` is a step itself: it has `returned`, and its `return()` already returns its input at once.

### `syncStep(generator, source)`

The sync steps from the source to `generator`, as `awaited()` or `parallel()` reads them.

- **Guarantees:** `return()` stops the source at once, then closes the sync steps and the source. A sync callback among them can abort the signal, and so return them, while they run: then the source refuses every read from that moment, so a `filter` that skips items stops reading, and they're closed once the read under way has returned. A sync generator can't be closed while it runs.
- **Cost:** a flag set around each read, sync.

### `whileOpen(iterable, isOpen)`

For what a step reads besides its input: `flatMap`'s inner iterables.

- **Guarantees:** `isOpen()` is checked before each read. Once it fails, the iterable is closed, even when nothing was read from it, and the iteration ends. So a mapper that was still running at the stop has nothing it returned read.
- **Cost:** a wrapper per inner iterable, and one check per read: it hands on the inner iterator's own results. A sync iterable stays sync, so `for await` still awaits its items. The async flow uses it only with the checks on.

### `oneAtATime(fn)`

Calls of `fn` made one at a time, each once the one before it has settled, in the order they were made.

- **Guarantees:** once a call fails, the calls still waiting reject with its error without calling `fn` (#270). The caller adds its own skip: a step or resolver starts no call once it has stopped, failed or been returned.
- **Cost:** two promises per call.
- **Used for:** `parallel()` reading the async step before it (#271): an async generator queues `next()` calls inside itself, where no stop can reach them, so it's given one at a time and each checks the stop when it starts. And `onNext` of a step or resolver that declares `oneAtATime: true` (`batch`, `reduce`, `toSortedIncrementally`).

### `IParallelStep`: `stop()` and `stopped`

The second argument of a parallel `onNext` call.

- **`stop()`** ends the step once the calls under way have finished: it returns the steps before it at once, starts no `onNext` call after it, and the step ends as if its input had ended. An error from closing the steps before it is what the reader gets (#304).
- **`stopped`** is true once the step has stopped or been returned. A call reads it when it resumes, because only the call knows whether its item came before or after the stop: `takeWhile` drops an item, or an error, whose predicate settles after the first `false`, and `flatMap` reads no inner item once it's set.

## How each kind of step is built

- **Async operators** are `async function*` over the step before them, an `IStep`, and nothing else: `map`, `filter`, `tap`, `take`, `takeWhile`, `drop`, `dropLast`, `takeLast`, `flat`, `chunkBy`, `batch`, `mapPairwise`, `reversed`. Three read more:
  - `flatMap` reads its inner iterables through `whileOpen`, open while its input isn't returned;
  - `lift` hands the step before it to the middleware, so the middleware's reads stop too;
  - `sorted` doesn't sort what it read once its input was returned: the one async operator that calls a callback after its input ends.
- **Parallel operators** are `onNext` and `onDone` configs that `ParallelGenerator` runs, as today. `take` and `takeWhile` call `step.stop()`. `flatMap` reads its inner iterables while `!step.stopped`. `batch` declares `oneAtATime`.
- **Flow switches:**
  - `awaited()` after sync steps: `syncToAwaited(syncStep(...))`.
  - `parallel()` after sync steps: a `ParallelGenerator` over `syncStep(...)`.
  - `parallel()` after async steps: a `ParallelGenerator` over `oneAtATime` reads of the step before it. It also records that the async steps are read ahead, which turns their checks on.
  - `awaited()` after parallel steps: `parallelToAwaited`, as an `asyncStep` whose `before` is the `ParallelGenerator`.
  - `parallel(m)` after `parallel(n)`: a `ParallelGenerator` over that `asyncStep`.
- **Async resolvers** are functions over the last step. The run returns the pipeline once they settle. `first` returns it itself before it resolves, as it does now.
- **Parallel resolvers** are `onNext`/`onDone` configs that `ParallelGeneratorResolver` runs over the last `ParallelGenerator`. An early resolve returns the pipeline and waits for it before it resolves (#304). `reduce` and `toSortedIncrementally` declare `oneAtATime`. `toSortedIncrementally`'s compare, called several times per item, isn't called once its input is returned (#253).

## The open bugs

The prototype's reproductions pass in 5 of 5 runs.

- **#295, steps before `parallel(n)` keep working after a later step rejects.** The failed `ParallelGenerator` returns the steps before it at once, and the resolver returns the whole chain when it rejects. The read under way then gives `done`, and the step that yields several items per read checks its step before reading again: `flatMap` through `whileOpen`, and a `lift` middleware through the step it reads. #296's 13 tests pass, and so do the 12 cases with an async step in between (`map(async)`, then `flatMap`; `filter(async)`, then `lift`), which prototype A (#305) fails 3 or 4 of.
- **#269, after an abort the steps before a running callback close only once it settles.** The abort returns the whole chain at once, and each step returns the one before it directly, not through the busy step's generator. Every row of #269's table closes at the abort, the async rows and `parallel(1, { signal }).flatMap(inner).map(never).awaited()` included. The two parallel rows #209 and #260 already fixed still pass. One `abort` listener per run, none left after it.
- **#304, an error from cleanup is an unhandled rejection in the parallel flow.** An early resolve waits for the pipeline's `return()`, and `take`/`takeWhile`'s `stop()` waits for its input's, before they settle. An error from closing it is what the caller gets, as in the async flow. Checked with `first`, `find`, `some`, `take` and `takeWhile`, with a sync and an async source.
- **#164, parallel `take(count)` reads item `count + 1`.** `take` calls `step.stop()` with its last item, so the step ends without reading another, even with `parallel(1)`. The `"STOP"` return value goes.

## What replaces today's mechanisms

| Today (where it came from)                                                                                           | In this design                                                                                                                                                                                                         |
| -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PipelineSignal` on the source (#262, #173)                                                                          | **Stays:** one signal per pipeline, given late. It also records whether a `parallel()` reads ahead. Only the run and `lift` read the signal.                                                                           |
| `SyncSource`'s signal check (#173)                                                                                   | **Replaced** by `stop()`, which `syncStep` calls. The class stays: it extends `Iterator` for the native helpers. A closure through `Iterator.from` would do too, if the sync benchmark shows it costs nothing.         |
| `AsyncSource`'s signal checks: no read after the abort, an item read during it dropped (#173)                        | **Replaced** by the same two checks on its own returned state. `return()` is the stop. It does `asyncStep`'s job, so the two can merge once `asyncStep` also never closes an iterator that has ended.                  |
| `untilAborted` in `awaited()` (#258)                                                                                 | **Replaced** by `syncStep`.                                                                                                                                                                                            |
| `untilAbortedAsync` on every async operator's input, around `flatMap`'s loops and `lift`'s output (#258)             | **Replaced** by `asyncStep`, which every async step reads the step before it through, and `whileOpen` for `flatMap`'s inner iterables.                                                                                 |
| `AsyncYielded`'s `#nextUntilAborted` and `#nextWithSignal`                                                           | **Replaced** by one `#next` that gives each step the step before it, and `#nextWithPipeline` for the two that also read the signal (`flatMap`, `lift`).                                                                |
| `ParallelGenerator#getState` reading the signal (#258)                                                               | **Removed:** the abort returns the chain, and a `ParallelGenerator`'s `return()` returns its input at once already.                                                                                                    |
| `ParallelGenerator`'s `aborted` state                                                                                | **Stays:** it's the step's `returned`. Settling the reads waiting for it and closing the `onNext` generators it holds stay too.                                                                                        |
| `"STOP"` from `take`/`takeWhile`'s `onNext`, `#asNotStopIteratorReturnResult`                                        | **Replaced** by `IParallelStep.stop()`, which can end the step right after an item: #164.                                                                                                                              |
| `takeWhile`'s `stopped` flag (#158)                                                                                  | **Replaced** by `step.stopped`, the step's own state, which `take` uses too. The rule stays.                                                                                                                           |
| `ParallelAbortError`                                                                                                 | **Removed:** dead code, nothing threw it.                                                                                                                                                                              |
| The signal checks after an `await` in `flatMapParallel` and `sortedAsync` (#258)                                     | **Replaced:** `flatMap` reads through `whileOpen`; `sorted` checks that its input wasn't returned before it sorts.                                                                                                     |
| `parallelAsync`'s `oneReadAtATime` (#271)                                                                            | **Stays,** as `oneAtATime`. An async generator queues `next()` calls inside itself, where no stop reaches them: it's the one thing a check at the start of a read can't cover.                                         |
| The resolvers' abort race on every read (`#abortable`, `pull`) (#173)                                                | **Replaced** by one listener per run, which returns the pipeline. From the abort on, the resolver's reads reject with the `reason`; a `for await` races each read against it.                                          |
| `dispose()` closing the last step and, separately, the source, for a step that hasn't started                        | **Replaced** by `return()` on the last step: it reaches every step and the source, started or not. The sync flow keeps its `dispose()`.                                                                                |
| The promise chains in parallel `reduce`, `batch` (#270) and `toSortedIncrementally` (#229), with their signal checks | **Replaced** by `oneAtATime: true` on the config. `ParallelGenerator` and `ParallelGeneratorResolver` run those `onNext` calls one at a time, and skip the waiting ones once they've settled, failed or been returned. |
| `toSortedIncrementally`'s compare checking the signal (#253)                                                         | **Stays,** checking that its input wasn't returned: the one callback called several times per item.                                                                                                                    |
| `ParallelGenerator#error`, `ParallelGeneratorResolver#reject`                                                        | **Stay:** an error travels down to the reader. A failing `ParallelGenerator` returns its input.                                                                                                                        |
| `ParallelGeneratorResolver#resolve`'s `void generator.return()`                                                      | **Replaced** by waiting for the `return()`, so an early resolve gets an error from closing the pipeline (#304).                                                                                                        |
| The generators' `finally` blocks, and `for await` returning what it reads                                            | **Stay:** a step's own cleanup runs when its generator is returned.                                                                                                                                                    |
| `throttle(parallel)` on `ParallelGenerator#next`                                                                     | **Stays:** the slot limit. Phase 2 would replace it.                                                                                                                                                                   |

## Cost

Measured on the prototype against `dev` 55cd9e6, on Node 24: the median of 60 runs after 3 warm-ups, in three processes per tree, alternating with the other tree. [#314's prototype PR](https://github.com/jEnbuska/yielded/pull/316) has the script and every process's figures.

| Scenario                                                    | `dev` (ms) | Prototype (ms) | Change |
| ----------------------------------------------------------- | ---------: | -------------: | -----: |
| sync: map, filter, map over 200k                            |       10.1 |           10.2 |    +1% |
| sync: flatMap, lift, take over 200k                         |       36.1 |           35.8 |    −1% |
| async: 3 trivial async steps over 200k                      |         80 |           77.2 |    −3% |
| async: 3 trivial sync steps over 200k                       |       82.7 |           80.3 |    −3% |
| async: 3 trivial async steps over 200k, with a signal       |      147.7 |          100.4 |   −32% |
| parallel(8): 3 trivial async steps over 50k                 |      152.2 |          144.1 |    −5% |
| parallel(8): real async work, 2,000 items, 1 ms each        |      324.1 |          323.4 |     0% |
| async steps, then parallel(8): real async work, 2,000 items |      333.5 |          332.5 |     0% |
| async steps, then parallel(8): trivial async steps over 50k |        155 |          152.1 |    −2% |
| parallel(4) after a slow async source, 300 items            |      369.4 |          363.5 |    −2% |

- **No scenario costs more than noise.** The sync flow's code doesn't change, apart from one check in `SyncSource`.
- **With a signal, a third faster:** one listener per run, where `dev` adds and removes one on every read, and one check per read, where `dev` has an async wrapper on every step and a race on every resolver read.
- **Where the checks are on** (a signal, or a `parallel()` after async steps), each async step pays one `.then` per read. That costs nothing visible next to the wrappers it replaces, or next to real async work.

The maintainer sets the acceptable cost. One choice is open:

- **Checks only where a read can be under way** (the prototype). A pipeline with no signal and no `parallel()` after async steps pays nothing.
- **Checks always on,** a little simpler, with no `readsAhead` record. Three trivial async steps over 200,000 items without a signal then take 99 ms instead of 80: +24% over `dev`, as prototype B measured.

## Phases

1. **The step model on today's structure:** this page, as the prototype implements it. It fixes #295, #269, #304 and #164 and removes the mechanisms above, with no public API change. It touches `src/generators/step.ts` (new), the sources, `ParallelGenerator`, the resolvers' base classes, the flow switches and a few operators, and the two test tables' lines for `reduceParallel` and `ParallelGenerator.create`. **It leaves fewer mechanisms, not fewer lines:** without comments, the files it touches go from 2,020 to 2,158 lines of code. `step.ts` is 149 of them, and `ParallelGenerator` grows by 27 for `stop()`, `oneAtATime` and passing on close errors.
2. **One scheduler per parallel segment,** replacing one `ParallelGenerator` per operator. **Recommended, but not needed for any of the bugs, so after phase 1, as its own ticket and design.** Phase 1 leaves `ParallelGenerator` as complex as it is now: a queue, a buffer that takes turns, pending lists, a done promise and a `throttle`, per operator. One scheduler would run each item through the segment's `onNext` steps with `n` items in flight across the segment, which is what [the docs](../docs/topics/parallel-order.md#shared-slots) promise, and keep the operators' configs as they are. In this model it's one more step: its `return()` returns its input at once, and `stop()` ends the segment. The hard parts are `flatMap`'s fan-out, which must still spread an item's inner items over the free slots, and the buffering steps (`chunkBy`, `takeLast`, `batch`'s rest), whose `onDone` items go through the rest of the segment.

## Known limits

- **A busy step closes once its callback settles.** A step waiting on a callback that never settles, or on a read of such a step, isn't closed. The steps before it are. Releasing waiting reads at the stop would close them too, at the cost of one promise per read, so it's left out.
- **At the abort, cleanup runs inside `abort()`.** Returning the chain synchronously runs the `finally` blocks of idle steps before `controller.abort()` returns, where today they ran a microtask later. A cleanup error there is caught and ignored, as after any stop.
- **A `lift` middleware is user code:** once its step is returned, nothing reads it, but work it does between its own `await`s isn't stopped, like a callback already running. It gets the signal for that.

## See also

- `src/generators/step.ts`: the building blocks.
- [#314](https://github.com/jEnbuska/yielded/issues/314): the ticket, with the maintainer's decisions.
- [`src/CLAUDE.md`](CLAUDE.md)'s "Code style": functional by default.
