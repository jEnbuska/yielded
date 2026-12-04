# `parallel(count, options?)`

Switches the pipeline to the parallel flow: up to `count` items run at once through the steps after it, and they come out in the order they finish in.

```ts
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

await Yielded.from([300, 100, 200])
  .parallel(3)
  .map(async (ms) => {
    await sleep(ms);
    return ms;
  })
  .toArray();
// => [100, 200, 300]
```

## Base behaviour

- The steps after `parallel(count)`, up to the next `awaited()` or `parallel(m)`, share `count` slots: at most `count` items are in flight across all of them at once. As soon as one item is through, the next one starts ([Shared slots](../topics/parallel-order.md#shared-slots)).
- Items leave each step in the order they finish in, not in the source's order ([Completion order](../topics/parallel-order.md#completion-order)).
- Each item that reaches `parallel(count)` is awaited, and so is each value a later callback returns. The resolver returns a `Promise` ([The three flows](../topics/flows.md)).
- `options.signal` is an `AbortSignal` for the whole pipeline, the steps before `parallel(count)` and the source included ([Abort signals](../topics/abort-signals.md)).
- It's lazy: nothing runs until a resolver or a `for await...of` loop consumes the pipeline.

It pays off for independent async work, such as requests, timers or file reads. For sync callbacks, it only adds overhead.

```ts
const pages = await Yielded.from(urls)
  .parallel(5)
  .map(async (url) => (await fetch(url)).json())
  .toArray();
```

## In each flow

### Sync

On a sync pipeline, the steps before `parallel(count)` stay sync, and are read as the parallel steps need items. Here the slots fill as items finish:

```ts
await Yielded.from([550, 450, 300, 10, 100])
  .parallel(3)
  .map(async (ms) => {
    await sleep(ms);
    return ms;
  })
  .toArray();
// => [300, 10, 100, 450, 550]
```

550, 450 and 300 start at once. 300 finishes first, at 300 ms, and 10 takes its slot; 10 finishes at 310 ms, and 100 takes its slot, finishing at 410 ms, before 450 and 550.

### Async

On an async pipeline, the steps before `parallel(count)` still take their items one at a time, in order: `parallel(count)` changes only the steps after it.

```ts
let running = 0;
let most = 0;

await Yielded.from([1, 2, 3, 4])
  .awaited()
  .map(async (n) => {
    most = Math.max(most, ++running);
    await sleep(10);
    running--;
    return n;
  })
  .parallel(4)
  .map(async (n) => n * 2)
  .toArray();
// => [2, 4, 6, 8]
// most is 1
```

### Parallel

On a parallel pipeline, `parallel(m)` starts a new part with `m` slots of its own. The steps between the two keep the first `count`:

```ts
await Yielded.from(urls)
  .parallel(2) // at most 2 downloads at once
  .map(async (url) => fetch(url))
  .parallel(10) // at most 10 parses at once
  .map(async (response) => response.json())
  .toArray();
```

`lift`, `sorted` and `reversed` aren't in the parallel flow, since they need the items in one order: call [`awaited()`](awaited.md) before them ([Methods not in every flow](../topics/flows.md#methods-not-in-every-flow)).

**To keep the source's order**, use `awaited()` instead of `parallel(count)`, or `parallel(1)`, which runs one item at a time:

```ts
await Yielded.from([300, 100, 200])
  .parallel(1)
  .map(async (ms) => {
    await sleep(ms);
    return ms;
  })
  .toArray();
// => [300, 100, 200]
```

## Buffering and reading ahead

To keep `count` items in flight, the source and the steps before `parallel(count)` are read up to `count` items ahead of what the steps after it have finished. When the pipeline stops early, up to `count` items may already have been read and started. If reading an item has a cost or a side effect, lower `count`, or move that work after the step that stops the pipeline ([Reading ahead](../topics/parallel-order.md#reading-ahead)).

```ts
const read = [];
function* numbers() {
  for (let n = 1; n <= 100; n++) {
    read.push(n);
    yield n;
  }
}

await Yielded.from(numbers()).parallel(2).take(1).toArray();
// => [1]
// read is [1, 2]
```

## Stopping and closing

When the pipeline stops early, with `take`, `first`, an error or an abort, the steps before `parallel(count)` and the source are closed right away, without waiting for the items in flight. A callback already running isn't stopped, but its result goes no further, and an error it throws later is ignored ([Stopping early](../topics/stopping-early.md)).

## Errors

- The first error thrown by a step after `parallel(count)`, a step before it or the source rejects the resolver right away. Nothing new starts after it, and later errors from the callbacks still running are ignored ([In the parallel flow](../topics/errors.md#in-the-parallel-flow)).
- `count` must be an integer from 1 to 50: anything else, `0`, `51`, `1.5`, `"2"` or `Infinity` included, throws a `RangeError` when `parallel(count)` is called.

  ```ts
  Yielded.from([1, 2, 3]).parallel(0);
  // throws RangeError: parallel(count): count must be an integer from 1 to 50, but got 0
  ```

- A second signal throws a `TypeError` when `parallel(count)` is called: the pipeline already has one, from `Yielded.from`, `awaited()` or an earlier `parallel(count)`, even if it's the same signal ([One signal per pipeline](../topics/abort-signals.md#one-signal-per-pipeline)). `{ signal: undefined }` gives no signal, and never throws. An invalid `count` throws its `RangeError` first, without giving the pipeline the signal.

## Edge cases

- An empty source gives an empty result, and no callback is called.
- `parallel(1)` runs one item at a time, in the source's order, like `awaited()`, but it's still the parallel flow: `lift`, `sorted` and `reversed` aren't there.
- Right after `parallel(count)` on a source, before any async step, the items are still in the source's order.
- The type of the items after it is `Awaited<T>`.

## See also

- Topics: [Order and concurrency in the parallel flow](../topics/parallel-order.md), [The three flows](../topics/flows.md), [Abort signals](../topics/abort-signals.md), [Errors](../topics/errors.md), [Stopping early](../topics/stopping-early.md).
- Operators: [`awaited`](awaited.md), to go back to one item at a time; [`Yielded.from`](from.md).
