# `awaited()`

Switches the pipeline to the async flow: each item, and each value a later callback returns, is awaited, one item at a time, in order.

```ts
await Yielded.from([1, 2, 3])
  .awaited()
  .map(async (n) => n * 2)
  .toArray();
// => [2, 4, 6]
```

## Base behaviour

- The steps after `awaited()` are in the async flow ([The three flows](../../../docs/topics/flows.md)): their callbacks may return a `Promise`, which is awaited before the item goes on, and the resolver returns a `Promise`.
- Each item that reaches `awaited()` is awaited too, so a pipeline of `Promise`s gives their values:

  ```ts
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  await Yielded.from([sleep(20).then(() => "slow"), "fast"])
    .awaited()
    .toArray();
  // => ["slow", "fast"]
  ```

- Items go through the steps after it one at a time: the next item is read only once the one before it has been through every step. So the order stays the order the items reach `awaited()` in.
- It's lazy: nothing runs until a resolver or a `for await...of` loop consumes the pipeline.

## In each flow

### Sync

On a sync pipeline, `awaited()` is where it becomes async. The sync steps before it stay sync: their callbacks aren't awaited.

```ts
await Yielded.from([1, 2, 3])
  .map((n) => n * 10)
  .awaited()
  .map(async (n) => n + 1)
  .toArray();
// => [11, 21, 31]
```

### Async

An async pipeline has no `awaited()`: it's already awaited, and TypeScript reports the call.

### Parallel

After `parallel(count)`, `awaited()` ends the parallel part: the steps after it take the items one at a time, **in the order they arrive, which is the order the parallel steps finished in**, not the source's order ([Completion order](../../../docs/topics/parallel-order.md#completion-order)):

```ts
await Yielded.from([100, 200, 50, 10])
  .parallel(4)
  .map(async (n) => {
    await sleep(n);
    return n;
  })
  .awaited()
  .toArray();
// => [10, 50, 100, 200]
```

`awaited()` is also how to use `takeWhile` after `parallel(count)`, since it isn't in the parallel flow ([Methods not in every flow](../../../docs/topics/flows.md#methods-not-in-every-flow)). It then stops at the first item to finish with `false`, not the first one in the source's order ([`takeWhile`](../takeWhile/README.md#parallel)):

```ts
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

## Buffering and reading ahead

- **After a sync or async step:** `awaited()` buffers nothing and reads nothing ahead. It reads the next item when the step after it asks for one.
- **After `parallel(count)`:** the parallel steps before it keep up to `count` items in flight, and their results wait in `awaited()` until the steps after it ask for them. So up to `count` items may have been read ahead of what the steps after it have taken ([Reading ahead](../../../docs/topics/parallel-order.md#reading-ahead)).

## Stopping and closing

When a step after `awaited()` stops the pipeline early, with `take`, `first` or an error for example, `awaited()` closes the steps before it and the source, so a source generator's `finally` blocks run ([Stopping early](../../../docs/topics/stopping-early.md)). After `parallel(count)`, the items still in flight there are dropped: a callback already running isn't stopped, but its result goes no further.

With a signal, an abort closes the whole pipeline the same way, also when a sync callback before `awaited()` is the one that aborts: the source reads nothing more.

```ts
const controller = new AbortController();
const read = [];
function* numbers() {
  for (let n = 1; n <= 5; n++) {
    read.push(n);
    yield n;
  }
}

await Yielded.from(numbers(), { signal: controller.signal })
  .map((n) => {
    if (n === 2) controller.abort();
    return n;
  })
  .awaited()
  .toArray()
  .catch((error) => error.name);
// => "AbortError"
// read is [1, 2]
```

## Errors

- An error from a step before or after `awaited()`, or from the source, rejects the resolver ([Errors](../../../docs/topics/errors.md)). So does an item that is a `Promise` and rejects:

  ```ts
  await Yielded.from([
    Promise.resolve(1),
    Promise.reject(new Error("bad item")),
  ])
    .awaited()
    .toArray()
    .catch((error) => error.message);
  // => "bad item"
  ```

## Edge cases

- An empty source gives an empty result: `await Yielded.from([]).awaited().toArray()` is `[]`.
- Only one level is awaited, as with `await`: an item that is a `Promise` of a `Promise` gives the inner value, since a `Promise` never resolves to another `Promise`, but a `Promise` inside an array stays a `Promise`.
- The type of the items after it is `Awaited<T>`.

## See also

- Topics: [The three flows](../../../docs/topics/flows.md), [Abort signals](../../../docs/topics/abort-signals.md), [Order and concurrency in the parallel flow](../../../docs/topics/parallel-order.md), [Errors](../../../docs/topics/errors.md), [Stopping early](../../../docs/topics/stopping-early.md).
- Operators: [`parallel`](../parallel/README.md), to run items at once instead; [`takeWhile`](../takeWhile/README.md), which is used after `parallel(count)` through `awaited()`; [`Yielded.from`](../../../docs/from.md), which gives an async pipeline straight from an async source.
