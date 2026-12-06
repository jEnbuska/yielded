# `toLast(count)`

Returns the last `count` items as a new array, oldest first, or all of them if there are fewer.

```ts
Yielded.from([1, 2, 3, 4, 5]).toLast(2);
// => [4, 5]
```

## Base behaviour

- It reads the whole source, keeps the last `count` items it has read, and returns them in the order they came.
- If the source has fewer than `count` items, it returns all of them:

  ```ts
  Yielded.from([1, 2]).toLast(5);
  // => [1, 2]
  ```

- `toLast(0)` returns `[]` without reading the source.
- It's a resolver: it ends the pipeline. To carry on after it, start a new pipeline from its result:

  ```ts
  Yielded.from(await Yielded.from([1, 2, 3, 4, 5]).awaited().toLast(3))
    .map((n) => n * 2)
    .toArray();
  // => [6, 8, 10]
  ```

It replaces the `takeLast(count)` operator, which yielded nothing until it had read the whole source too.

## In each flow

### Sync

It returns the array itself, as in the examples above.

### Async

After `awaited()`, or on an async source. It returns a `Promise` of the array. Items are read one at a time, in order, so the result is the same as in the sync flow:

```ts
await Yielded.from([1, 2, 3, 4])
  .awaited()
  .map(async (n) => n * 10)
  .toLast(2);
// => [30, 40]
```

### Parallel

After `parallel(count)`. It returns a `Promise` of the array.

**The items are the last `count` to finish, in the order they finished**, not the last ones in the source ([Completion order](../../../docs/topics/parallel-order.md#completion-order)). Right after `parallel(count)` on a source, with no async step between, that's the source's order. After an async step, it may not be:

```ts
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

await Yielded.from([30, 10, 50, 20])
  .parallel(4)
  .map(async (n) => {
    await sleep(n);
    return n;
  })
  .toLast(2);
// => [30, 50], the two that finished last
```

For the source's last items, run the async steps in the async flow, with `awaited()` instead of `parallel(count)`.

## Buffering and reading ahead

It holds up to `count` items while it reads the source, and every item for `toLast(Infinity)` or a source with fewer than `count` items. It holds them in a buffer that overwrites the oldest item once it's full, so a large `count` costs no more per item than a small one. The buffer grows only as items are read: a large `count` takes no memory up front.

## Stopping and closing

It reads the source to its end, so a source generator's `finally` blocks run then, and it closes the pipeline once it settles.

```ts
function* numbers() {
  try {
    yield* [1, 2, 3];
  } finally {
    console.log("closed");
  }
}

Yielded.from(numbers()).toLast(2);
// logs "closed"
// => [2, 3]
```

`toLast(0)` closes the pipeline without reading it. A source generator that was never read hasn't started, so it has no `finally` blocks to run.

## Errors

- `count` is converted like `take`'s, when `toLast` is called: `"2"` is `2`, and `1.5` is `1`. `NaN`, a negative count or a finite count above `Number.MAX_SAFE_INTEGER` throws a `RangeError`, and a symbol or a bigint a `TypeError`, before anything is read:

  ```ts
  Yielded.from([1, 2, 3]).toLast(-1);
  // throws RangeError: toLast(count): count must be from 0 to Number.MAX_SAFE_INTEGER, or Infinity, but got -1
  ```

- An error from a step before `toLast` or from the source reaches the caller from `toLast`, and closes the source. Nothing is returned, not even the items read before it ([Errors](../../../docs/topics/errors.md)).
- An abort signal stops it with the signal's reason, in every flow ([Abort signals](../../../docs/topics/abort-signals.md)). In the async and parallel flows, it rejects with the reason. In a pipeline that stays sync, it throws the reason once the running callback is done, or before reading anything if the signal had already aborted ([A pipeline that stays sync](../../../docs/topics/abort-signals.md#a-pipeline-that-stays-sync)).

## Edge cases

- An empty source returns `[]`.
- `toLast(Infinity)` returns every item, like `toArray()`.
- On an endless source, it never returns, unless `count` is `0`. Put `take` before it to end the source:

  ```ts
  function* naturals() {
    let n = 1;
    while (true) yield n++;
  }

  Yielded.from(naturals()).take(10).toLast(3);
  // => [8, 9, 10]
  ```

## See also

- Topics: [Order and concurrency in the parallel flow](../../../docs/topics/parallel-order.md), [Errors](../../../docs/topics/errors.md).
- Operators: `dropLast`, which yields all but the last `count` items as it goes; `take`, for the first items.
- Resolvers: `last`, for the last item only; `toArray`, for every item.
