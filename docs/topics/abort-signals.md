# Abort signals

An `AbortSignal` stops an async or parallel pipeline from outside, the way it stops a `fetch`. This page covers where a pipeline takes its signal, what aborting does, and the errors a signal can throw. It applies to every operator and resolver; their pages link here instead of repeating it.

```ts
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const controller = new AbortController();

const done = Yielded.from([1, 2, 3, 4, 5, 6], { signal: controller.signal })
  .parallel(2)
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

A pipeline takes its signal in one place, `Yielded.from(source, { signal })`, and it covers the whole pipeline: the source and every step. `awaited()` and `parallel(count)` take no signal.

Here it also stops the sync `map` and the source before `awaited()`:

```ts
const controller = new AbortController();
const seen = [];

try {
  await Yielded.from([1, 2, 3, 4, 5], { signal: controller.signal })
    .map((n) => n * 10)
    .awaited()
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

`{ signal: undefined }`, or no options, gives no signal.

## What aborting does

If the signal aborts before the resolver settles:

- **The resolver rejects with the signal's `reason` right away**, without waiting for the callbacks still running. That's an `AbortError` `DOMException`, unless `abort(reason)` was given a reason of its own:

  ```ts
  const controller = new AbortController();
  const done = Yielded.from([1, 2, 3], { signal: controller.signal })
    .awaited()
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
- **No callback starts after the abort**, and no step reads on from `flatMap`'s inner iterables. A callback that's already running isn't stopped, but what it returns goes no further, and an error it throws is ignored.
- **Iterating with `for await...of` throws the same way**: the loop throws the signal's `reason`.

```ts
const controller = new AbortController();
const seen = [];

try {
  for await (const n of Yielded.from([1, 2, 3], {
    signal: controller.signal,
  }).awaited()) {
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
- **Once the resolver settles**, the pipeline no longer listens to the signal: aborting it then does nothing, and one long-lived signal can be shared by many pipelines without adding listeners to it. Building a pipeline adds no listener either; only a running resolver does.

## Giving the signal to your own work

The signal isn't passed to the callbacks. A callback already running when the signal aborts isn't stopped, so give the signal to the work it does yourself, such as a `fetch`:

```ts
const controller = new AbortController();

const pages = Yielded.from(urls, { signal: controller.signal })
  .parallel(5)
  .map(async (url) => {
    const response = await fetch(url, { signal: controller.signal });
    return response.json();
  })
  .toArray();
```

## A pipeline that stays sync

In a pipeline that stays sync, the source's first read after the abort closes it and throws the signal's `reason`, so nothing more is read. Nothing can stop a sync callback that's running: the resolver, a `for...of` loop or `next()` throws the reason at its next read of the source, and a resolver also once it's done. With a signal that had already aborted, a resolver throws before any callback runs.

```ts
const controller = new AbortController();
const seen = [];

try {
  Yielded.from([1, 2, 3, 4], { signal: controller.signal })
    .map((n) => {
      seen.push(n);
      if (n === 2) controller.abort();
      return n;
    })
    .toArray();
} catch (error) {
  error === controller.signal.reason;
  // => true
}
// seen is [1, 2]
```

To stop a sync pipeline on a condition, use `take`, [`takeWhile`](../../src/operators/takeWhile/README.md), `find` or `some` ([Stopping early](stopping-early.md)). Once the pipeline becomes async with `awaited()` or `parallel(count)`, the signal works as above, and covers the sync steps before them too.

## See also

- Topics: [Stopping early](stopping-early.md), [Errors](errors.md), [The three flows](flows.md).
- Operators: [`Yielded.from`](../../src/from/README.md), [`awaited`](../../src/operators/awaited/README.md), [`parallel`](../../src/operators/parallel/README.md).
