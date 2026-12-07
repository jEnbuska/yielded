# Stopping early

A pipeline stops before its source runs out when its result is decided early. This page covers what happens then, in every flow. Each operator's and resolver's page links here instead of repeating it.

## What stops a pipeline early

- Operators that end the pipeline: `take` once it has its items, and `takeWhile`, in the sync and async flows, at its predicate's first `false`.
- Resolvers that know their result before the end: `first`, `find` and `some` at the first match, and `every` at the first item that fails.
- An error thrown by a callback or the source ([Errors](errors.md)).
- An aborted `AbortSignal` ([Abort signals](abort-signals.md)).
- `break`, `return` or `throw` in a `for...of` or `for await` loop over the pipeline.

## The source is closed

When a pipeline stops early, every step before the one that stopped it is closed, the source included: a source generator's `finally` blocks run, so it can release what it holds, such as a file handle or a connection. In the sync flow, a stop closes only what it read, with its `return()`, as the native Iterator helpers do: the iterators of arrays, Sets, Maps and strings have no `return()`, so what the stop didn't read stays for the next read (see below).

```ts
function* numbers() {
  try {
    yield* [1, 2, 3, 4, 5];
  } finally {
    console.log("closed");
  }
}

Yielded.from(numbers()).take(2).toArray();
// logs "closed"
// => [1, 2]
```

- **Sync and async:** the source reads nothing it doesn't need. `take(2)` reads two items; `takeWhile` reads one more, the one its predicate returns `false` for.
- **Parallel:** the steps are closed right away, without waiting for the items still in flight. Up to `count` items may already have been read ([Reading ahead](parallel-order.md#reading-ahead)). A callback already running isn't stopped, but its result goes no further.

### What the next read gets

In the sync flow, the next resolver on a pipeline that stopped early, or on the one it's built from, gets what the stop left, as with `Iterator.from`. The steps it went through are done: a pipeline built with `map` gives nothing more, but the one it's built on gives the rest of an array.

```ts
const numbers = Yielded.from([1, 2, 3]);
numbers.map((n) => n * 10).first();
// => 10
numbers.toArray();
// => [2, 3]
```

A generator source was closed, so it gives nothing more. To drop the rest of an array, read it to the end, or don't read it again. In the async and parallel flows, a stop still closes the source for every later read.

## Errors after the stop are ignored

Once the result is decided, an error from a callback that was still running is ignored: the resolver returns the result it already has. This only happens in the parallel flow, the one where callbacks can still be running after the stop.

```ts
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

await Yielded.from([1, 2, 3])
  .parallel(3)
  .map(async (n) => {
    await sleep(n === 1 ? 50 : 1);
    if (n === 1) throw new Error("too late");
    return n;
  })
  .first();
// => 2, and the error for 1 is ignored
```

An error thrown before the result is decided reaches the caller from the resolver, as usual, and closes the source.
