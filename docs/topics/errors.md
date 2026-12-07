# Errors

An error thrown by a callback or by the source stops the pipeline and reaches the caller, from the resolver or the loop, in every flow. This page covers how it gets there in each flow, what happens to the source, and what happens when several callbacks throw in the parallel flow. It applies to every operator and resolver; their pages link here and say only what they throw themselves.

```ts
await Yielded.from([1, 2, 3])
  .awaited()
  .map(async (n) => {
    if (n === 2) throw new Error(`bad item ${n}`);
    return n;
  })
  .toArray()
  .catch((error) => error.message);
// => "bad item 2"
```

## How an error reaches the caller

- **Sync:** the resolver throws it, so catch it with `try...catch` around the call. A `for...of` loop over the pipeline throws it from the loop.
- **Async and parallel:** the resolver's `Promise` rejects with it, so `await` it in a `try...catch`, or use `.catch()`. A `for await...of` loop throws it from the loop.

The caller gets the value that was thrown, whatever it is: `undefined`, `null`, `0`, `""` and `false` are errors as much as an `Error` is, as they are for the native Iterator helpers.

```ts
try {
  Yielded.from([1, 2, 3])
    .map((n) => {
      if (n === 2) throw new Error("bad item");
      return n;
    })
    .toArray();
} catch (error) {
  error.message;
  // => "bad item"
}
```

The pipeline is lazy, so an error from a callback or the source is thrown when the pipeline runs, not when it's built ([Laziness](flows.md#laziness)). The items yielded before the error are lost to a resolver, which settles with the error only; a loop has already seen them:

```ts
const seen = [];
try {
  for (const n of Yielded.from([1, 2, 3]).map((n) => {
    if (n === 2) throw new Error("bad item");
    return n;
  })) {
    seen.push(n);
  }
} catch (error) {
  error.message;
  // => "bad item"
}
// seen is [1]
```

These count as errors from the source too:

- a source generator that throws;
- a `Promise` given to `Yielded.from` that rejects;
- an item that is a `Promise` and rejects, once `awaited()` or `parallel(count)` awaits it.

```ts
await Yielded.from(Promise.reject(new Error("no data")))
  .toArray()
  .catch((error) => error.message);
// => "no data"
```

## An error closes the source

An error stops the pipeline early, so every step before the one that threw is closed, the source included, and a source generator's `finally` blocks run ([Stopping early](stopping-early.md)):

```ts
function* numbers() {
  try {
    yield* [1, 2, 3, 4, 5];
  } finally {
    console.log("closed");
  }
}

try {
  Yielded.from(numbers())
    .map((n) => {
      if (n === 3) throw new Error("bad item");
      return n;
    })
    .toArray();
} catch (error) {
  error.message;
  // => "bad item"
}
// logs "closed"
```

## In the parallel flow

Up to `count` callbacks run at once, so more than one can throw.

- **The first error to be thrown wins:** the resolver rejects with it right away, without waiting for the callbacks still running. "First" is in time, not in the source's order.
- **Nothing new starts after it.** No callback is called for an item that hadn't started, and the source is closed.
- **The callbacks still running aren't stopped,** but their results go no further, and the errors they throw later are ignored.

```ts
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

await Yielded.from([1, 2, 3])
  .parallel(3)
  .map(async (n) => {
    await sleep(100 - n * 30);
    throw new Error(`bad item ${n}`);
  })
  .toArray()
  .catch((error) => error.message);
// => "bad item 3", the first to throw
```

The same holds for an error thrown after the pipeline has stopped for another reason, such as `first()` finding its item: it's ignored ([Errors after the stop are ignored](stopping-early.md#errors-after-the-stop-are-ignored)).

## Errors and abort signals

If the pipeline's signal aborts before an error is thrown, the resolver rejects with the signal's `reason`, and a callback's error after that is ignored ([Abort signals](abort-signals.md#what-aborting-does)).

## Errors from the methods themselves

A method can also throw when it's called, before the pipeline runs, for an argument it rejects. For example, `parallel(count)` throws a `RangeError` for a `count` that isn't an integer from 1 to 50, and `Yielded.from(source, { signal })` throws a `TypeError` for a `source` it can't read or a `signal` that isn't an `AbortSignal`. Each method's page lists what it throws.

## See also

- Topics: [Stopping early](stopping-early.md), [Abort signals](abort-signals.md), [Order and concurrency in the parallel flow](parallel-order.md), [The three flows](flows.md).
