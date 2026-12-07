# How a pipeline stops

The sync flow stops as the language does, and the async and parallel flows through their `IPipelineSignal`. Before adding a check, a flag or a listener of your own to make something stop, find where it fits here. If it doesn't fit, change this model and this page, rather than adding a second way to stop.

## The sync flow: the language's own

The sync flow is built on `Iterator.from(source)` and the native Iterator helpers (#411), and stops as they do: a stop calls `return()` down the chain, on what it read, and nothing more (the spec's `IteratorClose`). The steps it went through are done afterwards, and the source is closed only if it has a `return()`, so a source without one, such as an array's iterator, keeps the rest for the next read. Nothing closes anything after a run.

- **The source** is `syncSource` (`flows/sync/SyncSource.ts`): `Iterator.from(source)` itself, which returns an iterator that inherits from `Iterator.prototype` as it is and wraps any other, reading its `next` once. With the user's `AbortSignal`, a wrapper whose next read after the abort closes the source and throws the signal's `reason`, so every read of the pipeline after the abort throws it (#383). That's the only stopping the sync flow adds to the language.
- **The steps** are native helpers: `map`, `filter`, `take`, `drop` and `flatMap`, and `tap`, `mapPairwise`, `dropLast` and `flat`, built on them. A helper's `return()` closes its input even before its first read. `takeWhile` and `batch`, which the helpers can't express, are generators made into steps by `closesInput` (`operators/utils/closesInput.ts`), which does the same and hands them out through `Iterator.from`'s wrapper, without `throw()`.
- **The resolvers** are the native ones (`toArray`, `find`, `some`, `every`, `reduce`, `forEach`), or ours over `for...of`, `reduce` or `return()`, which close what they stop early as the native ones do and nothing after the end. `YieldedResolver` throws the user's `reason` if the signal has aborted by the time one is done.
- **The pipeline's iterator methods** are its last step's (`withMethodsOf`, and `YieldedResolver`'s `next` getter): with no steps, those of `Iterator.from(source)`, so no `return()` over an array and a generator's `throw()` (#404). `for...of`, `using` and `next()` by hand stop as on a native helper. The pipeline is its own iterator (#406).
- **`awaited()` and `parallel()`** give the flow after them its own `PipelineController`, over the same `AbortSignal`, and read the sync steps through `untilAborted`, which that controller's abort closes once. Its abort never reaches the sync pipeline it's built from. `untilAborted` also checks the signal, because the consumer after it asks for its next item before the steps close, and a sync `flatMap` would otherwise pass on what it buffered.

## The async and parallel flows: the `IPipelineSignal`

`pipeline/PipelineSignal.ts`. `Yielded.from` makes one `PipelineController` per async pipeline, over the user's `AbortSignal` if they gave one, and `awaited()` and `parallel()` one for the flow after a sync pipeline. Every `AsyncYielded` and `ParallelYielded` of the pipeline holds it. Only `Yielded.from` knows the source: every step after it knows a generator and the `IPipelineSignal`.

- **Two kinds of abort.** The user's signal aborting is _the user's abort_: the resolver rejects, or throws, with its `reason`. `abort()` on the `IPipelineSignal` is _the pipeline's own abort_: the steps stop and the source closes, but nothing throws because of it, and the user's signal is never aborted.
- **`aborted`** is true after either. **`throwIfAborted()`** throws only after the user's abort.
- **`abort()`** closes the source and returns what its `return()` does, so a caller can await it and get an error from the source's `finally`.
- **`promise`** rejects at either abort. Reading it starts listening to the user's signal, until `abort()`, so read it only once a run starts, never when a step is built.
- **`whenAborted(signal, callback)`** calls `callback` at either abort, and returns the function that unsubscribes it. Use it for anything that happens once per item or per read: a promise keeps every reaction until it settles, so racing `promise` for each item grows memory without end.
- **`proxy()`** gives the steps after a step that stops what's before it an `IPipelineSignal` of their own. It aborts with the user's signal, and its `abort()` aborts the signal before it too, but that signal's `abort()` leaves it alone.

### Who aborts it

- **The user**, through their `AbortSignal`.
- **The async or parallel resolver, when it's done**, whether it returned, threw or was disposed: `PipelineRunner.dispose()` closes the last step, then aborts the `IPipelineSignal`, which closes the source even if nothing read it.
- **A parallel resolver satisfied early** (`first`, `find`, `some`, `every`): `ParallelGeneratorResolver` aborts it before it resolves, and rejects with an error from closing the source.
- **A `for await` loop that ends without an error**, at a `break`, an error in its body, or the end of the pipeline: `iterateAbortable` (`pipeline/abortable.ts`) aborts it and waits for the source to close, then closes the steps, as a `for await` over the source would. A loop that fails, because the pipeline threw or the user's signal aborted, closes the pipeline without waiting.
- **A parallel `take`**, at its `count`-th item: it aborts the `IPipelineSignal` of the steps before it, and the steps after it get a `proxy()`.

### How each layer stops

- **The sources:** `AsyncSource`, and `untilAborted` over the sync steps, read nothing once the signal has aborted. `AsyncSource` drops an item whose read finished after the abort, and its `return()` doesn't wait behind a read that hasn't settled, since an async generator closes only once its reads do.
- **The async steps that call callbacks** read their input through `untilAbortedAsync`. It checks the signal before and after each read, and from its first read it closes its input at the abort, so the steps before a callback that never settles close at once (#269). A read that's done or throws ends it, as `untilAborted`'s does: it unsubscribes, and `return()` no longer reaches its input, since nothing closes an iterator whose `next()` threw (#399). It unsubscribes once it closes too, so `flatMap`'s inner iterables, which use it in the async and parallel flows, keep nothing per item.
- **The parallel steps:** each `ParallelGenerator` checks the signal when it's asked for an item, and reacts to the abort from its first `next()`. Aborting closes what it reads and the `onNext` generators it buffers.
- **The resolvers** run through `PipelineRunner` and its `Async` and `Parallel` subclasses. Each rejects with the user's `reason` if the signal has aborted before it runs or by the time it's done, and races the run against the user's abort with `abortable` (`pipeline/abortable.ts`), so it rejects at once, without waiting for the items in progress.

## Errors

An error from a callback or the source reaches the caller from the resolver. In the sync flow, an error from closing the source reaches the caller too, as natively: the stop's `return()` runs inside the resolver. In the async and parallel flows, an error from closing the pipeline after the result is out has no caller left: catch it with `ignoreError` (`utils/ignoreError.ts`) so it isn't reported as unhandled. The exceptions are a parallel early stop, which awaits the close and rejects with its error (#304), and a `for await` loop that ends without an error, which awaits it and throws its error at a `break` (#347), unless a read of the source is still in flight.

## Adding an operator or a resolver

- In the sync flow, build an operator from the native helpers where they can express it, and otherwise make a generator into a step with `closesInput`. A resolver reads its input with a native resolver, `for...of`, or `next()` and `return()`, so it closes what it stops early and nothing more. Neither gets a signal.
- Give it the `IPipelineSignal` only if it reads it, as its first argument after its input, or as its first argument when it has none.
- An async operator that calls a callback reads its input through `untilAbortedAsync`, as `AsyncYielded`'s `#nextUntilAborted` does. A parallel operator is a `ParallelGenerator` config, and needs nothing more.
- An operator that stops what's before it, as `take` does, gives the steps after it a `proxy()` and aborts the signal before it.
- A resolver that stops early in the parallel flow just resolves: `ParallelGeneratorResolver` aborts the signal for it.
- Subscribe per item or per read with `whenAborted`, and unsubscribe when the read settles or the step closes.
