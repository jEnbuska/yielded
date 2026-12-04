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

After `parallel(count)`. Items reach `takeWhile` in the order the steps before it finish in, not in the source's order ([Order and concurrency in the parallel flow](../topics/parallel-order.md)). Right after `parallel(count)` on a source, that's the source order.

**With a sync predicate**, every item that reaches `takeWhile` before the first `false` is yielded, and none after it:

```ts
await Yielded.from([1, 2, 5, 3])
  .parallel(3)
  .takeWhile((n) => n < 4)
  .toArray();
// => [1, 2]
```

After an async step, "before" means "finished earlier":

```ts
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

await Yielded.from([30, 10, 50, 20])
  .parallel(4)
  .map(async (n) => {
    await sleep(n);
    return n;
  })
  .takeWhile((n) => n < 40)
  .toArray();
// => [10, 20, 30]
```

**With an async predicate, the result can be unexpected.** Up to `count` predicates run at once, and `takeWhile` follows the order they finish in. Once one returns `false`, nothing more is yielded: an item whose predicate returns `true` after that is dropped, even if it came earlier in the source. The result can change from run to run.

```ts
await Yielded.from([1, 2, 5])
  .parallel(3)
  .takeWhile(async (n) => {
    await sleep(100 / n);
    return n < 3;
  })
  .toArray();
// => [], because 5's predicate finishes first, with false
```

For a predictable result, use a sync predicate, or `awaited()` before `takeWhile` to check the items one at a time, in the order they arrive:

```ts
await Yielded.from([1, 2, 5])
  .parallel(3)
  .awaited()
  .takeWhile(async (n) => {
    await sleep(100 / n);
    return n < 3;
  })
  .toArray();
// => [1, 2]
```

## Buffering and reading ahead

`takeWhile` buffers nothing.

- **Sync and async:** it reads one item past the last one it yields, the one its predicate returns `false` for, and then closes the source.
- **Parallel:** the steps before it keep up to `count` items in flight, so when the first `false` comes, up to `count` more items may already have been read from the source ([Reading ahead](../topics/parallel-order.md#reading-ahead)). They're dropped. With a sync predicate, it isn't called for them. With an async predicate, the ones already running aren't stopped, but their results are dropped.

## Stopping and closing

At the first `false`, `takeWhile` closes the steps before it and the source, so a source generator's `finally` blocks run ([Stopping early](../topics/stopping-early.md)). Then the pipeline ends, and the resolver returns what was yielded.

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

In the parallel flow, they're closed right away, without waiting for the predicates or the callbacks before `takeWhile` that are still running.

## Errors

- An error thrown before the first `false`, by the predicate, a step before `takeWhile` or the source, reaches the caller from the resolver, as usual, and closes the source.
- After the first `false`, nothing more runs in the sync and async flows. In the parallel flow, an error thrown by a predicate or a callback before `takeWhile` that was still running is ignored: the result is already decided ([Errors after the stop are ignored](../topics/stopping-early.md#errors-after-the-stop-are-ignored)).

## Edge cases

- An empty source yields nothing, and the predicate is never called.
- If the predicate returns `false` for the first item, nothing is yielded.
- If it never returns `false`, every item is yielded, and the source runs to its end. On an endless source, the pipeline never ends.
- The predicate gets the item only, with no index, unlike `filter`'s.
- In the sync flow, the predicate can't be async: a `Promise` would always count as `true`, so TypeScript rejects it. Call `awaited()` first.

## See also

- Topics: [Order and concurrency in the parallel flow](../topics/parallel-order.md), [Stopping early](../topics/stopping-early.md).
- Operators: `take`, to stop after a number of items; `filter`, to skip items without stopping.
- Resolvers: `find` and `some`, to stop at the first match.
