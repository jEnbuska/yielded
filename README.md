# Yielded

A TypeScript library for composing and transforming values from synchronous iterables and asynchronous generators through a uniform, lazy-evaluated pipeline API.

[![CI](https://img.shields.io/github/actions/workflow/status/jEnbuska/yielded/ci.yml?branch=main&label=CI)](https://github.com/jEnbuska/yielded/actions)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9+-blue.svg)](https://www.typescriptlang.org/)
[![Node](https://img.shields.io/badge/Node.js-22+-green.svg)](https://nodejs.org/)
[![npm](https://img.shields.io/badge/npm-@jenbuska/yielded-red.svg)](https://www.npmjs.com/package/@jenbuska/yielded)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](https://www.npmjs.com/package/@jenbuska/yielded?activeTab=dependencies)

## Features

- 🔄 **Lazy Evaluation** - Operations don't process the entire sequence up front; each value flows through the pipeline one at a time
- 🚀 **Parallel Processing** - Built-in support for concurrent async operations with configurable concurrency limits
- 🔗 **Unified API** - Same familiar API for both sync iterables and async iterators
- 📦 **Native Iterator Extension** - Extends the native [Iterator API](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Iterator/Iterator) with additional utilities
- 🛡️ **Type-Safe** - Full TypeScript support with comprehensive type inference
- 🎯 **Cancelable** - Integrated AbortSignal support for canceling async operations
- 🌊 **Composable** - Chain multiple operations together for complex data transformations
- 🪶 **Zero Dependencies** - No external runtime dependencies; installs nothing beyond the package itself

## Compatibility

**Node.js Requirements**

This library requires **Node.js 22 or newer**. CI tests it on Node 22, 24 and 26.

> **Why 22?** The library calls the native [Iterator helpers](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Iterator#iterator_helper_methods) and `Promise.withResolvers` directly, with no polyfills, and Node 22 is the oldest maintained release that has both. Node 20 reached end of life in April 2026.

**Browser Support:**

- ✅ **Chrome** 122+
- ✅ **Firefox** 131+
- ✅ **Edge** 122+
- ✅ **Safari** 18.4+

These are the first versions with the native Iterator helpers, which the library uses without polyfills. The published bundle targets ES2022 syntax and has no runtime dependencies, so it needs no additional configuration in these browsers.

**TypeScript Configuration**

No special TypeScript `lib` settings are needed specifically for this package. The table below shows what standard configs already cover everything:

| Environment                | Recommended `lib`            | Notes                                                                 |
| -------------------------- | ---------------------------- | --------------------------------------------------------------------- |
| Node.js                    | `["ES2022"]` or `["ESNext"]` | `AbortSignal` (for the `signal` option) is included via `@types/node` |
| Browser (React, Vue, etc.) | `["ES2022", "DOM"]`          | Standard browser config; `AbortSignal` comes from the `DOM` lib       |

> **`DOM.Iterable` is NOT required by `@jenbuska/yielded`.**  
> You may see it in the `examples/react-vite` project — that is standard boilerplate for Vite browser apps (it adds `Symbol.iterator` support to DOM APIs such as `NodeList` and `HTMLCollection`) and has nothing to do with this library's types. Include it in your own config if your application code iterates over DOM collections directly.

## Installation

```bash
npm install @jenbuska/yielded
```

## Quick Start

```typescript
import { Yielded } from "@jenbuska/yielded";

// Simple transformation pipeline
const result = Yielded.from([1, 2, 3, 4, 5])
  .filter((n) => n % 2 === 0)
  .map((n) => n * 2)
  .toArray();
// => [4, 8]

// Async data processing with parallel operations
const customers = await Yielded.from(contractorIds)
  .parallel(5) // Process up to 5 at a time
  .flatMap(async (id) => await fetchCustomers(id))
  .awaited() // Back to sequential processing
  .filter((customer) => customer.isActive)
  .sorted((a, b) => a.name.localeCompare(b.name))
  .take(10)
  .toArray();
```

## Core Concepts

### Lazy Evaluation

Operations in Yielded are **lazy** - they don't execute until you consume the result. This means you can chain multiple transformations efficiently without creating intermediate arrays:

```typescript
Yielded.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
  .filter((n) => n % 2 === 0) // Not executed yet
  .map((n) => n * 2) // Not executed yet
  .take(3) // Not executed yet
  .toArray(); // NOW all operations execute
// => [4, 8, 12]
```

### Creating Yielded Instances

```typescript
// From arrays
Yielded.from([1, 2, 3]);

// From any iterable
Yielded.from(new Set([1, 2, 3]));
Yielded.from("hello"); // chars: 'h', 'e', 'l', 'l', 'o'

// From async iterables
Yielded.from(asyncGenerator());

// From promises
Yielded.from(Promise.resolve([1, 2, 3]));

// From an async source, with an AbortSignal for the whole pipeline (see
// "Cancellation")
Yielded.from(asyncGenerator(), { signal: controller.signal });
```

### Cancellation

An `AbortSignal` stops a pipeline where it waits: on an async source, after `awaited()` and after `parallel(n)`. Give it to one of them, and it covers the whole pipeline, the steps before it included:

- `Yielded.from(source, { signal })`, for an async source: an async iterable or async generator, or a `Promise` of one or of an iterable;
- `awaited({ signal })`;
- `parallel(count, { signal })`.

A pipeline that stays sync has no signal: nothing else runs while it runs, so stop it on a condition with `takeWhile`, `find` or `take`. `Yielded.from` with a sync source takes no options, and a signal there throws a `TypeError`. A pipeline has one signal at most: giving it a second one, even the same one, throws a `TypeError` when `awaited()` or `parallel()` is called. `{ signal: undefined }` gives no signal.

```typescript
const controller = new AbortController();
const promise = Yielded.from(hugeDataset)
  .parallel(10, { signal: controller.signal })
  .map(async (item) => await processItem(item))
  .toArray();

// Later: rejects the promise with controller.signal.reason, and closes the
// pipeline and its source
controller.abort();

try {
  await promise;
} catch (error) {
  if (error !== controller.signal.reason) throw error;
  // aborted
}
```

- If the signal aborts before the resolver settles, the resolver rejects with the signal's `reason` right away, without waiting for the items in progress, as `fetch` does: an `AbortError` `DOMException`, unless you passed one to `abort(reason)`. Every step of the pipeline is closed, the source and the steps before `awaited()` or `parallel()` included (its `finally` blocks run).
- The source reads nothing more, also when a sync callback before `awaited()` or `parallel()` is the one that aborts.
- No callback starts after the abort, and no step reads on from `flatMap`'s inner iterables or `lift`'s middleware: a callback already running isn't stopped, but what it returns goes no further.
- A signal that is already aborted when the resolver starts rejects before anything is read from the source.
- Iterating with `for await` throws the same way.
- Once the resolver settles, the pipeline no longer listens to the signal, so one long-lived signal can be shared by many pipelines.
- The signal isn't passed to your callbacks, except to [`lift`](#liftmiddleware)'s middleware, as its second argument: give it to the work they do yourself, such as `fetch(url, { signal })`.

## API Reference

### Transformation Operations

Transform values as they flow through the pipeline:

#### [`map(mapper)`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Iterator/map)

Transform each value with a mapping function.

```typescript
Yielded.from([1, 2, 3])
  .map((n) => n * 2)
  .toArray();
// => [2, 4, 6]
```

#### [`filter(predicate)`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Iterator/filter)

Keep only values that pass the predicate test.

```typescript
Yielded.from([1, 2, 3, 4, 5])
  .filter((n) => n % 2 === 0)
  .toArray();
// => [2, 4]
```

#### [`flatMap(mapper)`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Iterator/flatMap)

Map each value to an iterable (an array, a `Set`, a generator, ...) or an iterator, and flatten the results one level.

```typescript
Yielded.from([1, 2, 3])
  .flatMap((n) => [n, n * 2])
  .toArray();
// => [1, 2, 2, 4, 3, 6]
```

Like the native [`Iterator.prototype.flatMap`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Iterator/flatMap), the mapper can't return anything else, a string included: that's a type error, and throws a `TypeError` at runtime. To yield a single value, use `map`. In the async and parallel flows, the mapper may also return an async iterable, or a Promise of an iterable, and the items' Promises are awaited:

```typescript
await Yielded.from([1, 2])
  .parallel(2)
  .flatMap(async (n) => [n, fetchDouble(n)]) // fetchDouble returns a Promise
  .awaited()
  .toArray();
// => [1, 2, 2, 4], in order of completion
```

In the parallel flow, the items of different inner iterables may interleave, as above, instead of coming one inner iterable after the other. `parallel(1)` keeps the order of the sync and async flows.

#### [`flat(depth?)`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/flat)

Flatten nested arrays up to the specified depth (default: 1).

```typescript
Yielded.from([
  [1, 2],
  [3, [4, 5]],
])
  .flat()
  .toArray();
// => [1, 2, 3, [4, 5]]
```

In the parallel flow, the items of different arrays may interleave, as in `flatMap`.

### Slicing Operations

Control which values pass through:

#### [`take(count)`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Iterator/take)

Take only the first `count` values.

```typescript
Yielded.from([1, 2, 3, 4, 5]).take(3).toArray();
// => [1, 2, 3]
```

#### [`drop(count)`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Iterator/drop)

Skip the first `count` values.

```typescript
Yielded.from([1, 2, 3, 4, 5]).drop(2).toArray();
// => [3, 4, 5]
```

#### `takeLast(count)`

Take only the last `count` values.

```typescript
Yielded.from([1, 2, 3, 4, 5]).takeLast(2).toArray();
// => [4, 5]
```

#### `dropLast(count)`

Drop the last `count` values.

```typescript
Yielded.from([1, 2, 3, 4, 5]).dropLast(2).toArray();
// => [1, 2, 3]
```

#### `takeWhile(predicate)`

Take values while the predicate returns `true`, and stop the pipeline at the first `false`. See [`takeWhile` in the docs](https://github.com/jEnbuska/yielded/blob/main/docs/operators/takeWhile.md).

### Sorting and Ordering

#### `sorted(comparator?)`

Sort all values using an optional comparator function. It buffers the whole source, then sorts once, like `Array.prototype.toSorted`: O(n log n), stable, `undefined` last. The comparator must return a number, in every flow.

```typescript
Yielded.from([3, 1, 4, 1, 5]).sorted().toArray();
// => [1, 1, 3, 4, 5]

Yielded.from(["banana", "apple", "cherry"])
  .sorted((a, b) => a.localeCompare(b))
  .toArray();
// => ['apple', 'banana', 'cherry']
```

#### `reversed()`

Reverse the order of all values.

```typescript
Yielded.from([1, 2, 3]).reversed().toArray();
// => [3, 2, 1]
```

### Batching and Grouping

#### `batch(predicate)`

Group values into arrays, ending each array where the predicate says so.

`predicate(acc, index)` is called after each value is added to the current batch: `acc` is that batch, with the value last, and `index` is the value's index among all the values. Return `true` to keep adding to the batch, or `false` to end it, with that value in it. When the source ends, a batch that is still open is yielded too.

```typescript
Yielded.from([1, 2, 3, 4, 5, 6, 7])
  .batch((acc) => acc.length < 3)
  .toArray();
// => [[1, 2, 3], [4, 5, 6], [7]]
```

In the async and parallel flows the predicate may return a `Promise<boolean>`. In the parallel flow values reach `batch` in completion order, so batches hold them in that order.

#### `chunkBy(keySelector)`

Group all values by the key the selector returns, one array per key. Values with the same key end up in the same array, even when they aren't next to each other.

`chunkBy` buffers the whole source and yields the arrays once it has ended, in the order their keys were first seen. In a parallel pipeline, a value is seen once it and its key have resolved, so both the arrays and the values in them can be in a different order from the source.

```typescript
Yielded.from([1, 1, 2, 2, 1])
  .chunkBy((n) => n)
  .toArray();
// => [[1, 1, 1], [2, 2]]
```

#### `groupBy(keySelector, groups?)`

Group all values by the result of the key selector function, like [`Object.groupBy`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Object/groupBy): the key selector gets each value and its index, and the result is a null-prototype object, so any key works, `"toString"` and `"__proto__"` included. Keys listed in `groups` are always in the result, with an empty array if no value has them.

```typescript
Yielded.from([
  { type: "fruit", name: "apple" },
  { type: "vegetable", name: "carrot" },
  { type: "fruit", name: "banana" },
]).groupBy((item) => item.type);
// => {
//   fruit: [{ type: 'fruit', name: 'apple' }, { type: 'fruit', name: 'banana' }],
//   vegetable: [{ type: 'vegetable', name: 'carrot' }]
// }
```

### Async and Parallel Operations

#### `parallel(concurrency, options?)`

Process async operations with limited concurrency. Returns a `ParallelYielded` instance.

**Note:** `concurrency` must be an integer between 1 and 50 (inclusive). `options.signal` is an `AbortSignal` for the whole pipeline (see [Cancellation](#cancellation)).

```typescript
await Yielded.from([1, 2, 3, 4, 5])
  .parallel(2) // Max 2 concurrent operations
  .map(async (n) => {
    await delay(100);
    return n * 2;
  })
  .awaited()
  .toArray();
// => [2, 4, 6, 8, 10]
```

#### `awaited(options?)`

Convert parallel or async operations back to sequential async processing. `options.signal` is an `AbortSignal` for the whole pipeline (see [Cancellation](#cancellation)).

```typescript
Yielded.from([Promise.resolve(1), Promise.resolve(2)])
  .awaited()
  .map((n) => n * 2)
  .toArray();
```

### Utility Operations

#### `tap(callback)`

Execute a side effect for each value without modifying the stream.

```typescript
Yielded.from([1, 2, 3])
  .tap((n) => console.log("Processing:", n))
  .map((n) => n * 2)
  .toArray();
// Logs: Processing: 1, Processing: 2, Processing: 3
// => [2, 4, 6]
```

The callback's return value is ignored and never awaited, in every flow, so a Promise it returns doesn't hold anything back, and its rejection is an unhandled rejection. To wait for async work for each value, use `map` in an `awaited()` or `parallel()` pipeline.

#### `mapPairwise(mapper)`

Transform consecutive pairs of values.

```typescript
Yielded.from([1, 2, 3, 4])
  .mapPairwise((prev, next) => next - prev)
  .toArray();
// => [1, 1, 1]
```

#### `lift(middleware)`

Apply a custom generator transformation.

```typescript
Yielded.from([1, 2, 3])
  .lift(function* (gen) {
    for (const value of gen) {
      yield value;
      yield value * 10;
    }
  })
  .toArray();
// => [1, 10, 2, 20, 3, 30]
```

The middleware's second argument is the pipeline's `signal`, even one given by an `awaited()` or `parallel()` after `lift` (`undefined` without one, as in a pipeline that stays sync), so it can stop the work it waits on when the pipeline is aborted. A middleware that takes only the generator works as before.

```typescript
Yielded.from(urls)
  .awaited({ signal: controller.signal })
  .lift(async function* (gen, signal) {
    for await (const url of gen) {
      const response = await fetch(url, { signal });
      yield await response.text();
    }
  })
  .toArray();
// controller.abort() rejects it, and cancels the fetch in progress
```

### Terminal Operations (Resolvers)

These operations consume the iterator and return a final result:

#### [`toArray()`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Iterator/toArray)

Collect all values into an array.

```typescript
Yielded.from([1, 2, 3]).toArray();
// => [1, 2, 3]
```

#### `toSet()`

Collect all values into a Set.

```typescript
Yielded.from([1, 2, 2, 3]).toSet();
// => Set { 1, 2, 3 }
```

#### [`toSorted(comparator?)`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/toSorted)

Return a sorted array without modifying the original. Like `Array.prototype.toSorted`, it sorts once the whole source has been read: O(n log n), stable, `undefined` last. The comparator must return a number, in every flow. For a comparator that may return a Promise, use `toSortedIncrementally`, in the async and parallel flows only.

```typescript
Yielded.from([3, 1, 2]).toSorted();
// => [1, 2, 3]
```

#### `toSortedIncrementally(comparator?)`

Async and parallel flows only. Like `toSorted`, but the comparator may return a number or a Promise of one, and each value is inserted into the sorted result as soon as it's read, in O(log n) comparisons. Each value is inserted before the next one is read, so a comparator that rejects stops reading. With `parallel(n)` and `n` of 2 or more, the next values are read while one is being inserted.

```typescript
await Yielded.from([3, 1, 2])
  .awaited()
  .toSortedIncrementally(async (a, b) => a - b);
// => [1, 2, 3]
```

#### [`toReversed()`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/toReversed)

Return a reversed array.

```typescript
Yielded.from([1, 2, 3]).toReversed();
// => [3, 2, 1]
```

#### [`reduce(reducer, initialValue?)`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Iterator/reduce)

Reduce all values to a single value.

`initialValue` is a plain value in every flow, as in the native `reduce`: it isn't awaited, so `await` a Promise before passing it. In the async and parallel flows the reducer may return a Promise.

**Note:** Without `initialValue`, throws a `TypeError` if the iterator is empty.

```typescript
Yielded.from([1, 2, 3, 4, 5]).reduce((sum, n) => sum + n, 0);
// => 15

Yielded.from([1, 2, 3]).reduce((max, n) => Math.max(max, n));
// => 3
```

#### [`forEach(callback)`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Iterator/forEach)

Execute a function for each value. As with the native `Iterator.prototype.forEach`, the callback returns nothing: in the async and parallel flows, a Promise it returns is not awaited and its rejection is not caught. A callback that throws stops `forEach`, which throws or rejects with its error. To await async work for each value, use `map` in an `awaited()` or `parallel()` pipeline, followed by [`consume`](#consume): `.map(async (n) => { await save(n); return n; }).consume()`.

```typescript
Yielded.from([1, 2, 3]).forEach((n, index) => console.log(`${index}: ${n}`));
// Logs: 0: 1, 1: 2, 2: 3
```

#### `consume()`

Consume all values without collecting them (useful for side effects).

```typescript
Yielded.from([1, 2, 3])
  .tap((n) => console.log("Saving:", n))
  .consume();
```

#### [`find(predicate)`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Iterator/find)

Find the first value that passes the predicate.

```typescript
Yielded.from([1, 2, 3, 4, 5]).find((n) => n > 3);
// => 4
```

#### [`some(predicate)`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Iterator/some)

Check if any value passes the predicate.

```typescript
Yielded.from([1, 2, 3, 4, 5]).some((n) => n > 3);
// => true
```

#### [`every(predicate)`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Iterator/every)

Check if all values pass the predicate.

```typescript
Yielded.from([2, 4, 6, 8]).every((n) => n % 2 === 0);
// => true
```

#### `first(defaultValue?)`

Get the first value, like `Array.prototype.at(0)`.

On an empty iterator it returns `defaultValue`, or `undefined` without one; it doesn't throw. The type is `T | undefined`, or `T | TDefault` with a default.

```typescript
Yielded.from([1, 2, 3]).first();
// => 1

Yielded.from<number>([]).first(0);
// => 0 (typed number)

Yielded.from<number>([]).first();
// => undefined (typed number | undefined)
```

#### `last(defaultValue?)`

Get the last value, like `Array.prototype.at(-1)`.

On an empty iterator it returns `defaultValue`, or `undefined` without one; it doesn't throw. The type is `T | undefined`, or `T | TDefault` with a default. In the parallel flow it's the last item to finish.

```typescript
Yielded.from([1, 2, 3]).last();
// => 3

Yielded.from<number>([]).last(0);
// => 0 (typed number)

Yielded.from<number>([]).last();
// => undefined (typed number | undefined)
```

#### `count()`

Count the total number of values.

```typescript
Yielded.from([1, 2, 3, 4, 5]).count();
// => 5
```

#### `sumBy(selector?)`

Sum all values, optionally using a selector function.

```typescript
Yielded.from([1, 2, 3, 4, 5]).sumBy();
// => 15

Yielded.from([{ x: 1 }, { x: 2 }, { x: 3 }]).sumBy((obj) => obj.x);
// => 6
```

#### `minBy(selector?, defaultValue?)`

Find the minimum value, optionally using a selector function.

**Note:** Without `defaultValue`, throws a `TypeError` if the iterator is empty.

```typescript
Yielded.from([3, 1, 4, 1, 5]).minBy((n) => n);
// => 1

Yielded.from([{ x: 3 }, { x: 1 }, { x: 2 }]).minBy((obj) => obj.x);
// => {x: 1}

Yielded.from<{ x: number }>([]).minBy((obj) => obj.x, 0);
// => 0

Yielded.from<{ x: number }>([]).minBy((obj) => obj.x);
// Throws TypeError
```

#### `maxBy(selector?, defaultValue?)`

Find the maximum value, optionally using a selector function.

**Note:** Without `defaultValue`, throws a `TypeError` if the iterator is empty.

```typescript
Yielded.from([3, 1, 4, 1, 5]).maxBy();
// => 5

Yielded.from([{ x: 3 }, { x: 1 }, { x: 2 }]).maxBy((obj) => obj.x);
// => {x: 3}

Yielded.from<{ x: number }>([]).maxBy((obj) => obj.x, 0);
// => 0

Yielded.from<{ x: number }>([]).maxBy((obj) => obj.x);
// Throws TypeError
```

## Advanced Examples

### Real-World Data Processing

```typescript
import { Yielded } from "@jenbuska/yielded";

// Paginated API data fetching with parallel processing
async function getCustomersForOrganization(
  organizationId: string,
  pagination: PaginationArgs,
  signal?: AbortSignal,
) {
  const { page, pageSize, sortBy, sortDirection } = pagination;

  return (
    Yielded.from(getContractors(organizationId), { signal })
      // Allow up to 5 concurrent API calls
      .parallel(5)
      .flatMap(async (contractor) => {
        const customers = await getContractorCustomers(
          contractor.contractorId,
          { signal },
        );
        return customers.map((customer) => ({
          ...customer,
          contractorId: contractor.contractorId,
        }));
      })
      // Back to sequential processing
      .awaited()
      .filter((customer) => customer.isActive)
      .sorted(createComparator({ sortBy, sortDirection }))
      .drop(page * pageSize)
      .take(pageSize)
      .toArray()
  );
}
```

### Stream Processing with Error Handling

```typescript
async function processLogFiles(files: string[]) {
  return Yielded.from(files)
    .parallel(3)
    .flatMap(async (filename) => {
      try {
        const content = await readFile(filename);
        return parseLogEntries(content);
      } catch (error) {
        console.error(`Error processing ${filename}:`, error);
        return [];
      }
    })
    .awaited()
    .filter((entry) => entry.level === "ERROR")
    .groupBy((entry) => entry.timestamp.slice(0, 10)) // Group by date
    .toArray();
}
```

### Infinite Sequences

```typescript
function* fibonacci() {
  let [a, b] = [0, 1];
  while (true) {
    yield a;
    [a, b] = [b, a + b];
  }
}

// Take only what you need from infinite sequences
const firstTenFibs = Yielded.from(fibonacci()).take(10).toArray();
// => [0, 1, 1, 2, 3, 5, 8, 13, 21, 34]
```

## TypeScript Support

Yielded is written in TypeScript and provides full type inference:

```typescript
import { Yielded, type IYielded, type IAsyncYielded } from "@jenbuska/yielded";

// Types are automatically inferred
const numbers: IYielded<number> = Yielded.from([1, 2, 3]);
const strings = numbers.map((n) => n.toString()); // IYielded<string>
const evens = numbers.filter((n): n is 2 | 4 => n % 2 === 0); // Type narrowing works!

// Async types
const asyncNumbers: IAsyncYielded<number> = Yielded.from(asyncGenerator());
```

## Performance Considerations

- **Lazy evaluation** means operations only execute when needed, saving CPU cycles
- **Memory efficient** - processes one item at a time instead of creating intermediate arrays
- **Parallel processing** - leverage concurrency for I/O-bound async operations
- **Native methods** - uses native Iterator methods when available for better performance

### When to Use Yielded

✅ **Good use cases:**

- Processing large datasets that don't fit in memory
- Async data pipelines with multiple transformation steps
- Stream processing with lazy evaluation
- Parallel async operations with concurrency control

❌ **Consider alternatives:**

- Simple array operations where you need all data immediately (use native array methods)
- Very small datasets where overhead isn't worth it
- When you need random access to elements

## Browser and Node.js Support

**Node.js** (tested in CI on every supported major version):

- ✅ Node.js 22
- ✅ Node.js 24
- ✅ Node.js 26

**Browsers** (tested with Playwright in CI):

- ✅ Chrome 122+
- ✅ Firefox 131+
- ✅ Edge 122+
- ✅ Safari 18.4+

## Contributing

Contributions are welcome! Please read our [Contributing Guide](CONTRIBUTING.md) for details on our code of conduct and the process for submitting pull requests.

## License

MIT © [jEnbuska](https://github.com/jEnbuska)

## Related Resources

- [MDN: Iterator Protocol](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Iteration_protocols)
- [MDN: Iterator Helpers Proposal](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Iterator)
- [TC39 Iterator Helpers Proposal](https://github.com/tc39/proposal-iterator-helpers)
