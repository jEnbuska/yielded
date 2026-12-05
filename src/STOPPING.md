# How the async and parallel flows stop

The design [#314](https://github.com/jEnbuska/yielded/issues/314) settled on. Read it before changing how a step reads, closes or stops. It gives the rules, not their history: the PR that built them, [#315](https://github.com/jEnbuska/yielded/pull/315), lists what they replaced and the bugs they fixed.

## Why the flows need it

The sync flow stops the native way: a resolver or a loop calls `return()` on the last step, and each generator closes the one it reads. That isn't enough in the other two flows:

- An async generator queues `return()` behind a `next()` under way, so a step busy with a slow callback would keep the steps before it open until the callback settles (#269).
- The parallel flow has several reads under way at once, and a read that ends after the pipeline stopped mustn't start more work (#295).

## Stop, return and abort are different things

- **`stop()`**: no more data from upstream. The step and every step before it return `done` from then on without reading, and a read under way gives `done`, or drops its error. It's synchronous and closes nothing.
- **`return()`**: the iterator's own, which closes it and runs its `finally` blocks. Its native behaviour is kept: an async generator's `return()` still waits for a read under way.
- **The signal's abort**: the run rejects with the signal's reason at once, and the pipeline ends as when a resolver stops early.

A step is passed the step before it as an `IYieldedSource<TAsync, T>`: an iterable with `stopped`, `stop()` and `before`, the step before that.

## One place for each

| What                                                 | Where                                 |
| ---------------------------------------------------- | ------------------------------------- |
| A sync source's `next`, `return`, `throw` and `stop` | `SyncSource` (`generators/source.ts`) |
| An async step's                                      | `asyncStep()` (`generators/step.ts`)  |
| A parallel step's                                    | `ParallelGenerator`                   |
| Closing a pipeline                                   | `closeAll()` (`generators/step.ts`)   |
| The signal                                           | `AsyncResolversDisposableParent`      |

An operator reads its input like any iterable. It doesn't check the signal, and doesn't stop or close the steps before it: the run does. The exceptions are in "Stopping part of a pipeline".

## Ending a run

A run ends when its resolver settles, its loop ends or breaks, or its signal aborts. Then `dispose()`:

1. stops the last step, which stops each step before it through `before`, synchronously, so no step starts work after it;
2. closes every step with `closeAll()`, a microtask later, since a sync generator can't be returned while it runs. Each step is closed directly, with its `close()` or `return()`. An idle step closes at once. A busy one closes when its read ends, and nothing waits for it, so it doesn't keep the idle steps before it open.

`closeAll()` settles once the idle steps are closed, and rejects with an error from closing them. A parallel resolver that ends early awaits it (`ParallelGenerator.return()`), so that error reaches the caller (#304), as in the async flow.

## Stopping part of a pipeline

Only a step that needs no more items stops the steps before it while the steps after it go on:

- In the parallel flow, `take` and `takeWhile` call `step.stop()` (`IParallelStep`) once they have what they need. Their step starts no more `onNext` calls, yields what the calls under way still give, and stops and closes its input at once. `take` stops with its last item, not after reading one more (#164).
- A `ParallelGenerator` that fails stops and closes its input.

An operator that does work of its own between reads checks `stopped` before it: `flatMap` before each item of an inner iterable, `sorted` before it sorts, `takeWhile` when its predicate settles. A parallel `onNext` call reads `step.stopped` when it resumes, since only it knows whether its item came before the stop.

## One at a time

`oneAtATime(fn)` makes its calls one at a time, in order. Once a call fails, the calls waiting behind it reject without running (#270). The parallel flow reads an async step through it (#271), and calls the callbacks that must see the items one at a time through it: `batch`, `reduce` and `toSortedIncrementally`.

## The signal

A pipeline has one signal, read when its resolver runs. A signal gets one abort listener, the first time a run uses it, however many runs share it: the runs in progress with it are kept in a `WeakMap`, and a run adds and removes itself there without touching the signal. It can't be one shared promise that each run races: a promise keeps every reaction until it settles, so each race, and the item it gave, would be kept until the signal aborts.

## Limits

- `stop()` doesn't interrupt work under way. A step waiting for a callback that never settles stays waiting, and closes once it settles. The run doesn't wait for it: it has settled already.
- Callbacks get no signal, apart from `lift`'s middleware: a callback that should end at the abort needs the signal passed in by the caller.

## See also

[`docs/topics/abort-signals.md`](../docs/topics/abort-signals.md) and [`docs/topics/stopping-early.md`](../docs/topics/stopping-early.md): the same rules as users see them.
