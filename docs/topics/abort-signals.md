# Abort signals

An `AbortSignal` stops an async or parallel pipeline from outside, the way it stops a `fetch`. This page covers where a pipeline takes its signal, what aborting does, and the errors a signal can throw. It applies to every operator and resolver; their pages link here instead of repeating it.

```ts
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const controller = new AbortController();

const done = Yielded.from([1, 2, 3, 4, 5, 6])
  .parallel(2, { signal: controller.signal })
  .map(async (n) => {
    await sleep(50);
    return n * 2;
  })
  .toArray();

setTimeout(() => controller.abort(), 60);

try {
  await done;
} catch (error) {
  error === controller.signal.reason;
  // => true
  error.name;
  // => "AbortError"
}
```

## Where a signal goes

A pipeline takes its signal in one of three places, and it covers the whole pipeline, wherever it's given: the source and every step, those before the place it was given included.

- `Yielded.from(source, { signal })`, when the source is async: an async iterable or async generator, or a `Promise`.
- `awaited({ signal })`.
- `parallel(count, { signal })`.

Here the signal is given to `awaited()`, and it also stops the sync `map` and the source before it:

```ts
const controller = new AbortController();
const seen = [];

try {
  await Yielded.from([1, 2, 3, 4, 5])
    .map((n) => n * 10)
    .awaited({ signal: controller.signal })
    .forEach((n) => {
      seen.push(n);
      if (n === 20) controller.abort();
    });
} catch (error) {
  error === controller.signal.reason;
  // => true
}
// seen is [10, 20]
```

The signal is read when the pipeline runs, not when it's built, so a signal given to a later `awaited()` or `parallel()` still stops the steps built before it.

## One signal per pipeline

A pipeline has one signal at most. Giving it a second one, even the same signal again, throws a `TypeError` when that method is called:

```ts
const controller = new AbortController();

Yielded.from([1, 2, 3])
  .awaited({ signal: controller.signal })
  .parallel(2, { signal: controller.signal });
// throws TypeError: parallel: the pipeline already has a signal. ...
```

- `{ signal: undefined }`, or no options, gives no signal, and never throws.
- `Yielded.from` with a sync source takes no signal: passing one throws a `TypeError` ([A sync pipeline has no signal](#a-sync-pipeline-has-no-signal)).

## What aborting does

If the signal aborts before the resolver settles:

- **The resolver rejects with the signal's `reason` right away**, without waiting for the callbacks still running. That's an `AbortError` `DOMException`, unless `abort(reason)` was given a reason of its own:

  ```ts
  const controller = new AbortController();
  const done = Yielded.from([1, 2, 3])
    .awaited({ signal: controller.signal })
    .map(async (n) => {
      await sleep(50);
      return n;
    })
    .toArray();

  controller.abort(new Error("stopped"));
  await done.catch((error) => error.message);
  // => "stopped"
  ```

- **Every step of the pipeline is closed**, the source included, so a source generator's `finally` blocks run ([The source is closed](stopping-early.md#the-source-is-closed)). The source reads nothing more, also when a sync callback before `awaited()` or `parallel()` is the one that aborts.
- **No callback starts after the abort**, and no step reads on from `flatMap`'s inner iterables or `lift`'s middleware. A callback that's already running isn't stopped, but what it returns goes no further, and an error it throws is ignored.
- **Iterating with `for await...of` throws the same way**: the loop throws the signal's `reason`.

```ts
const controller = new AbortController();
const seen = [];

try {
  for await (const n of Yielded.from([1, 2, 3]).awaited({
    signal: controller.signal,
  })) {
    seen.push(n);
    if (n === 2) controller.abort();
  }
} catch (error) {
  error.name;
  // => "AbortError"
}
// seen is [1, 2]
```

## Before and after the resolver

- **A signal that's already aborted when the resolver starts** rejects it before anything is read from the source.
- **Once the resolver settles**, aborting the signal does nothing to the pipeline. A signal gets one abort listener, the first time a resolver runs with it, and keeps it until it aborts, however many pipelines share it: one long-lived signal can be shared by many pipelines without adding listeners to it. Building a pipeline adds no listener.

## Giving the signal to your own work

The signal isn't passed to the callbacks. A callback already running when the signal aborts isn't stopped, so give the signal to the work it does yourself, such as a `fetch`:

```ts
const controller = new AbortController();

const pages = Yielded.from(urls)
  .parallel(5, { signal: controller.signal })
  .map(async (url) => {
    const response = await fetch(url, { signal: controller.signal });
    return response.json();
  })
  .toArray();
```

`lift`'s middleware is the one exception: it gets the pipeline's signal as its second argument, or `undefined` when the pipeline has none.

## A sync pipeline has no signal

A pipeline that stays sync has no signal: nothing else runs while it runs, so nothing could abort it. Stop it on a condition with `take`, [`takeWhile`](../operators/takeWhile.md), `find` or `some` instead ([Stopping early](stopping-early.md)).

`Yielded.from` with a sync source takes no signal: TypeScript rejects it, and at run time it throws a `TypeError`. To stop a pipeline over a sync source from outside, give the signal to `awaited({ signal })` or `parallel(count, { signal })`: it covers the sync steps before them too.

```ts
Yielded.from([1, 2, 3], { signal: new AbortController().signal });
// throws TypeError: Yielded.from: a sync source takes no signal. ...
```

## See also

- Topics: [Stopping early](stopping-early.md), [Errors](errors.md), [The three flows](flows.md).
- Operators: [`Yielded.from`](../operators/from.md), [`awaited`](../operators/awaited.md), [`parallel`](../operators/parallel.md).
