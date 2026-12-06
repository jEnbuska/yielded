# `takeWhile(predicate)`

Yields items while `predicate` returns `true`, and stops the pipeline at the first `false`.

```ts
Yielded.from([1, 2, 3, 4, 1])
  .takeWhile((n) => n < 3)
  .toArray();
// => [1, 2]
```

## Base behaviour

- The predicate is called with each item, in turn. Items it returns `true` for are yielded to the next step.
- The first item it returns `false` for isn't yielded, and neither is anything after it, even an item that would pass again, like the last `1` above.
- At the first `false`, the source is closed and the pipeline ends. That makes `takeWhile` the way to stop an endless source on a condition:

  ```ts
  function* naturals() {
    let n = 1;
    while (true) yield n++;
  }

  Yielded.from(naturals())
    .takeWhile((n) => n * n < 30)
    .toArray();
  // => [1, 2, 3, 4, 5]
  ```

- It's lazy: nothing runs until a resolver or a loop consumes the pipeline.

## In each flow

### Sync

The predicate returns a `boolean`. Resolvers return the value itself, as in the examples above.

### Async

After `awaited()`, or on an async source. The predicate may return a `Promise<boolean>`. Items are checked one at a time, in order, so the result is the same as in the sync flow:

```ts
await Yielded.from([1, 2, 3, 4])
  .awaited()
  .takeWhile(async (n) => n < 3)
  .toArray();
// => [1, 2]
```

### Parallel

`takeWhile` isn't in the parallel flow ([Methods not in every flow](../../../docs/topics/flows.md#methods-not-in-every-flow)). After `parallel(count)`, call `awaited()` first, to switch to the async flow:

```ts
await Yielded.from(pages)
  .parallel(3)
  .map(fetchPage)
  .awaited()
  .takeWhile((page) => page.hasMore)
  .toArray();
```

**`takeWhile` then sees the items in the order the parallel steps finish in, not the source's order.** `awaited()` takes them one at a time, in the order they arrive, and doesn't bring back the source's order ([Order and concurrency in the parallel flow](../../../docs/topics/parallel-order.md)). The first item to finish with `false` stops the pipeline, even if items before it in the source are still running:

```ts
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

await Yielded.from([30, 10, 50, 20])
  .parallel(4)
  .map(async (n) => {
    await sleep(n);
    return n;
  })
  .awaited()
  .takeWhile((n) => n < 40)
  .toArray();
// => [10, 20, 30]
```

To stop at the first `false` in the source's order, keep the steps before `takeWhile` in order: use `awaited()` instead of `parallel(count)`, or `parallel(1)`:

```ts
await Yielded.from([30, 10, 50, 20])
  .parallel(1)
  .map(async (n) => {
    await sleep(n);
    return n;
  })
  .awaited()
  .takeWhile((n) => n < 40)
  .toArray();
// => [30, 10]
```

## Buffering and reading ahead

`takeWhile` buffers nothing.

It reads one item past the last one it yields, the one its predicate returns `false` for, and then closes the source. After `parallel(count)` and `awaited()`, the parallel steps keep up to `count` items in flight, so when the first `false` comes, up to `count` more items may already have been read from the source ([Reading ahead](../../../docs/topics/parallel-order.md#reading-ahead)). They're dropped, and the predicate isn't called for them.

## Stopping and closing

At the first `false`, `takeWhile` closes the steps before it and the source, so a source generator's `finally` blocks run ([Stopping early](../../../docs/topics/stopping-early.md)). Then the pipeline ends, and the resolver returns what was yielded.

```ts
function* numbers() {
  try {
    yield* [1, 2, 3, 4, 5];
  } finally {
    console.log("closed");
  }
}

Yielded.from(numbers())
  .takeWhile((n) => n < 3)
  .toArray();
// logs "closed"
// => [1, 2]
```

After `parallel(count)` and `awaited()`, the parallel steps are closed right away, without waiting for their callbacks that are still running.

## Errors

- An error thrown before the first `false`, by the predicate, a step before `takeWhile` or the source, reaches the caller from the resolver, as usual, and closes the source.
- After the first `false`, the predicate isn't called again. After `parallel(count)` and `awaited()`, an error thrown by a parallel step's callback that was still running is ignored: the result is already decided ([Errors after the stop are ignored](../../../docs/topics/stopping-early.md#errors-after-the-stop-are-ignored)).

## Edge cases

- An empty source yields nothing, and the predicate is never called.
- If the predicate returns `false` for the first item, nothing is yielded.
- If it never returns `false`, every item is yielded, and the source runs to its end. On an endless source, the pipeline never ends.
- The predicate gets the item only, with no index, unlike `filter`'s.
- In the sync flow, the predicate can't be async: a `Promise` would always count as `true`, so TypeScript rejects it. Call `awaited()` first.

## See also

- Topics: [Order and concurrency in the parallel flow](../../../docs/topics/parallel-order.md), [Stopping early](../../../docs/topics/stopping-early.md).
- Operators: `take`, to stop after a number of items, also in the parallel flow; `filter`, to skip items without stopping; [`awaited`](../awaited/README.md), to switch from the parallel flow to the async one.
- Resolvers: `find` and `some`, to stop at the first match.
