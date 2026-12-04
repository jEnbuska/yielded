# Order and concurrency in the parallel flow

`parallel(count)` runs up to `count` items at once through the steps after it. This page covers what that does to the order of the items, how the steps share the `count` slots, and how far ahead the source is read. Each operator's page links here instead of repeating it.

## Shared slots

`count` is for the whole part of the pipeline after `parallel(count)`, up to the next `awaited()` or `parallel(m)`, not for each step. Here at most 3 items are in flight at once, across both `map`s:

```ts
Yielded.from(urls)
  .parallel(3)
  .map(async (url) => fetch(url))
  .map(async (response) => response.json())
  .toArray();
```

As soon as one item is done with that part, the next one starts, so the pipeline keeps `count` items in flight until the source runs out.

`parallel(count)` doesn't change the steps before it: an `awaited()` before it still awaits its items one at a time, in order.

## Completion order

Items leave a step in the order they finish in, not in the source's order. The next step, and the resolver, see them in that order:

```ts
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

await Yielded.from([300, 100, 200])
  .parallel(3)
  .map(async (n) => {
    await sleep(n);
    return n;
  })
  .toArray();
// => [100, 200, 300]
```

- Right after `parallel(count)` on a source, before any async step, the items are still in the source's order.
- With `parallel(1)`, one item is in flight at a time, so the order is the source's, as in the async flow:

  ```ts
  await Yielded.from([300, 100, 200])
    .parallel(1)
    .map(async (n) => {
      await sleep(n);
      return n;
    })
    .toArray();
  // => [300, 100, 200]
  ```

- An operator that depends on the order, such as `takeWhile`, works on the order the items reach it in. An async callback of its own runs for up to `count` items at once too, and the operator can follow the order those callbacks finish in, which can change from run to run. Each such operator's page says what that means for it.
- `awaited()` after `parallel(count)` takes the items one at a time, in the order they arrive. It doesn't bring back the source's order.

To keep the source's order, use `awaited()` instead of `parallel(count)`, or sort the result.

## Reading ahead

To keep `count` items in flight, the source and the steps before `parallel(count)` are read up to `count` items ahead of what the steps after it have finished. When the pipeline stops early, with `take`, `takeWhile`, `find` or an error, up to `count` items may already have been read and started:

```ts
const read = [];
function* numbers() {
  for (let n = 1; n <= 100; n++) {
    read.push(n);
    yield n;
  }
}

await Yielded.from(numbers())
  .parallel(4)
  .takeWhile((n) => n < 3)
  .toArray();
// => [1, 2]
// read is [1, 2, 3, 4]
```

- Those items are dropped. A callback already running for one of them isn't stopped, but its result goes no further, and an error it throws is ignored ([Stopping early](stopping-early.md#errors-after-the-stop-are-ignored)).
- Once the resolver has settled, the steps before `parallel(count)` start no more work. A step that yields several items per read, such as `flatMap` or a `lift` middleware, yields none of those it still holds, and the callbacks after it don't run for them.
- If reading an item has a cost or a side effect, such as a request or a write, it can happen for up to `count` items that never reach the resolver. Lower `count`, or move that work after the step that stops the pipeline.
- In the sync and async flows, nothing is read ahead: a step reads the next item only when the step after it asks for one.
