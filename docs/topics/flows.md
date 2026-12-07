# The three flows

A pipeline runs in one of three flows: sync, async or parallel. The flow decides whether a resolver returns its value or a `Promise` of it, whether items are awaited, and how many are worked on at once. This page covers what each flow does, how a pipeline moves from one to another, and which methods aren't in every flow. Each operator's and resolver's page says what differs for it in each flow, and links here for the rest.

## Sync, async and parallel

| Flow     | How a pipeline gets it                                                        | Items                                              | A resolver returns |
| -------- | ----------------------------------------------------------------------------- | -------------------------------------------------- | ------------------ |
| Sync     | `Yielded.from` with a sync iterable, such as an array, a `Set` or a generator | One at a time, in order, never awaited             | The value          |
| Async    | `Yielded.from` with an async iterable or a `Promise`, or `awaited()`          | One at a time, in order, each awaited              | A `Promise` of it  |
| Parallel | `parallel(count)`                                                             | Up to `count` at once, in the order they finish in | A `Promise` of it  |

```ts
Yielded.from([1, 2, 3])
  .map((n) => n * 2)
  .toArray();
// => [2, 4, 6]

await Yielded.from([1, 2, 3])
  .awaited()
  .map(async (n) => n * 2)
  .toArray();
// => [2, 4, 6]

await Yielded.from([1, 2, 3])
  .parallel(3)
  .map(async (n) => n * 2)
  .toArray();
// => [2, 4, 6]
```

### Sync

Nothing is awaited. A callback that returns a `Promise` gives the `Promise` itself to the next step, so callbacks in the sync flow are sync:

```ts
Yielded.from([1, 2])
  .map(async (n) => n * 2)
  .toArray();
// => [Promise, Promise]
```

Call `awaited()` before the step to await what it returns. A sync pipeline is iterated with `for...of`, and only its source checks its `AbortSignal` ([Abort signals](abort-signals.md#a-pipeline-that-stays-sync)).

### Async

Each item is awaited, and so is what a callback returns, one item at a time, in the source's order. The result is the same as in the sync flow; only the resolver's return value is a `Promise`. An async pipeline is iterated with `for await...of`.

`awaited()` awaits the items themselves too, so a sync source of `Promise`s gives their values:

```ts
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

await Yielded.from([sleep(20).then(() => "slow"), "fast"])
  .awaited()
  .toArray();
// => ["slow", "fast"]
```

### Parallel

Up to `count` items are in flight at once through the steps after `parallel(count)`, and they leave each step in the order they finish in, not the source's:

```ts
await Yielded.from([sleep(20).then(() => "slow"), "fast"])
  .parallel(2)
  .toArray();
// => ["fast", "slow"]
```

How the steps share the `count` slots, the order items arrive in and how far ahead the source is read are in [Order and concurrency in the parallel flow](parallel-order.md). A parallel pipeline is iterated with `for await...of`.

## Laziness

Building a pipeline runs nothing. The source is read and the callbacks are called only once a resolver, such as `toArray()`, or a loop consumes the pipeline:

```ts
const calls = [];
const doubled = Yielded.from([1, 2, 3]).map((n) => {
  calls.push(n);
  return n * 2;
});
// calls is []

doubled.toArray();
// => [2, 4, 6]
// calls is [1, 2, 3]
```

- In the sync and async flows, each item goes through every step before the next item is read, so nothing is read that isn't needed, and a pipeline over an endless source ends as soon as its result is decided, with `take` or `find` for example.
- A step that has to hold items back before it can yield them, such as `dropLast`, says on its page what it buffers.
- In the parallel flow, the source is read up to `count` items ahead ([Reading ahead](parallel-order.md#reading-ahead)).
- A pipeline is read once, as it runs. A second resolver on it, or on a pipeline built from it, gets only what the first one left, so after a resolver that read to the end, nothing:

  ```ts
  const numbers = Yielded.from([1, 2, 3]);
  numbers.toArray();
  // => [1, 2, 3]
  numbers.toArray();
  // => []
  ```

  To read the same items again, call `Yielded.from` again.

- In the sync flow, a resolver that stops early leaves the rest, as `Iterator.from` does: it closes only what it read, and an array's, a Set's, a Map's or a string's iterator has nothing to close ([The source is closed](stopping-early.md#the-source-is-closed)). A generator is closed, and gives nothing more:

  ```ts
  const numbers = Yielded.from([1, 2, 3]);
  numbers.find((n) => n === 1);
  // => 1
  numbers.toArray();
  // => [2, 3]
  ```

  The async and parallel flows' stops still close the source for every later read.

## Moving between flows

`awaited()` and `parallel(count)` change the flow of the steps after them. The steps before them keep theirs.

```ts
await Yielded.from([1, 2, 3, 4])
  .map((n) => n * 10) // sync
  .parallel(2)
  .map(async (n) => n + 1) // parallel, up to 2 at once
  .awaited()
  .map(async (n) => n * 2) // async, one at a time
  .toArray();
// => [22, 42, 62, 82]
```

- **`awaited()`**, on a sync or parallel pipeline, gives an async one. After `parallel(count)`, it takes the items one at a time, in the order they arrive: that doesn't bring back the source's order.
- **`parallel(count)`**, on a sync, async or parallel pipeline, gives a parallel one. On a parallel pipeline, it starts a new part with its own `count`: the steps between the two `parallel`s keep the first `count`.
- **There's no way back to the sync flow.** Once a pipeline is async or parallel, its resolvers return a `Promise`.
- **The signal given to `Yielded.from` covers the whole pipeline**, the sync steps before the switch included ([Abort signals](abort-signals.md)).

## Methods not in every flow

Most operators and resolvers are in all three flows. These aren't:

| Method                  | Sync | Async | Parallel |
| ----------------------- | ---- | ----- | -------- |
| `awaited()`             | Yes  | No    | Yes      |
| `toSortedIncrementally` | No   | Yes   | Yes      |
| `takeWhile`             | Yes  | Yes   | No       |
| `batch`                 | Yes  | Yes   | No       |
| `reduce`                | Yes  | Yes   | No       |

- `awaited()` isn't on an async pipeline, which is already awaited.
- `toSortedIncrementally` takes a comparator that may be async, so it's only in the async and parallel flows. In the sync flow, use `toSorted`.
- `takeWhile` isn't after `parallel(count)`. Call `awaited()` first: it then stops at the first item to finish with `false`, since the items arrive in the order they finish in ([`takeWhile`](../../src/operators/takeWhile/README.md#parallel)).
- `batch` isn't after `parallel(count)` either. Call `awaited()` first: its batches then hold the items in the order they finish in, or in the source's order after `parallel(1)`.
- `reduce` isn't after `parallel(count)` either. Call `awaited()` first, as in `.parallel(count).map(f).awaited().reduce(reducer, initialValue)`: it then gets the items in the order they finish in, or in the source's order after `parallel(1)`.

TypeScript reports a method that isn't in the pipeline's flow.

## See also

- Topics: [Order and concurrency in the parallel flow](parallel-order.md), [Abort signals](abort-signals.md), [Errors](errors.md), [Stopping early](stopping-early.md).
- Operators: [`Yielded.from`](../../src/from/README.md), [`awaited`](../../src/operators/awaited/README.md), [`parallel`](../../src/operators/parallel/README.md).
