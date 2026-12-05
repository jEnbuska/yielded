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

**Node.js:** 22 or newer. CI tests the library on Node.js 22, 24 and 26.

> **Why 22?** The library calls the native [Iterator helpers](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Iterator#iterator_helper_methods) and `Promise.withResolvers` directly, with no polyfills, and Node 22 is the oldest maintained release that has both. Node 20 reached end of life in April 2026.

**Browsers:** Chrome 122, Firefox 131 and Safari 18.4 or newer, the first versions with the native Iterator helpers. Edge is Chromium-based, so Edge 122 or newer works too. The published bundle is ES2022 syntax with no runtime dependencies, so it needs no extra configuration.

CI runs the browser example ([`examples/react-vite`](examples/react-vite)) with Playwright in its current Chromium, Firefox and WebKit builds, WebKit standing in for Safari. It doesn't test the minimum versions above.

**TypeScript:** the published types use `Iterator`, `Symbol.dispose` and `Symbol.asyncDispose`, which TypeScript declares in the `ESNext` lib, and `AbortSignal` for the `signal` option:

| Environment | `lib`               | `AbortSignal` comes from                          |
| ----------- | ------------------- | ------------------------------------------------- |
| Node.js     | `["ESNext"]`        | `@types/node`, listed in `types` in TypeScript 6+ |
| Browser     | `["ESNext", "DOM"]` | the `DOM` lib                                     |

With `skipLibCheck: true`, TypeScript doesn't check the package's declarations, so an older `lib` such as `["ES2022"]` works too. Both examples are set up that way, and CI type-checks them with TypeScript 5.9.

`DOM.Iterable` isn't needed. `examples/react-vite` has it only because it's standard boilerplate for Vite apps.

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
const activeCustomers = await Yielded.from(contractorIds)
  .parallel(5) // Process up to 5 at a time
  .flatMap(async (id) => await fetchCustomers(id))
  .awaited() // Back to sequential processing
  .filter((customer) => customer.isActive)
  .toSorted((a, b) => a.name.localeCompare(b.name));

// A new pipeline carries on from the sorted array
const customers = Yielded.from(activeCustomers).take(10).toArray();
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
- No callback starts after the abort, and no step reads on from `flatMap`'s inner iterables: a callback already running isn't stopped, but what it returns goes no further.
- A signal that is already aborted when the resolver starts rejects before anything is read from the source.
- Iterating with `for await` throws the same way.
- Once the resolver settles, the pipeline no longer listens to the signal, so one long-lived signal can be shared by many pipelines.
- The signal isn't passed to your callbacks: give it to the work they do yourself, such as `fetch(url, { signal })`.

## Operators and resolvers

One line per method. A method with a page links to it in [the docs](https://github.com/jEnbuska/yielded/blob/main/docs/README.md), which give every flow, what it buffers and reads ahead, how it stops, what it throws and its edge cases. A method without a link has no page yet, and its JSDoc is the reference until it does.

### Operators

Operators are the steps that yield to the next one. They are lazy: nothing runs until a resolver consumes the pipeline.

#### Creating a pipeline and switching flows

| Operator                         | What it does                                                                                                                                                                                                                                       |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Yielded.from(source, options?)` | Starts a pipeline: in the sync flow from an iterable, in the async flow from an async iterable or a `Promise` of one or of an iterable. `options.signal`, for an async source only, covers the whole pipeline (see [Cancellation](#cancellation)). |
| `awaited(options?)`              | Switches to the async flow: awaits each item before the next step gets it. `options.signal` covers the whole pipeline. Not on an async pipeline, which is already awaited.                                                                         |
| `parallel(count, options?)`      | Switches to the parallel flow: the steps after it run up to `count` items at a time (1 to 50), which come out in the order they complete. `options.signal` covers the whole pipeline.                                                              |

#### Slicing

| Operator               | What it does                                                                                                                                                                                          |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `take(count)`          | Yields the first `count` items, then stops the pipeline.                                                                                                                                              |
| `drop(count)`          | Skips the first `count` items and yields the rest.                                                                                                                                                    |
| `dropLast(count)`      | Yields all but the last `count` items, holding `count` items back as it goes.                                                                                                                         |
| `takeWhile(predicate)` | Yields items while `predicate` is `true`, then stops the pipeline. Not after `parallel(n)`. See [`takeWhile` in the docs](https://github.com/jEnbuska/yielded/blob/main/docs/operators/takeWhile.md). |

#### Transforming

| Operator              | What it does                                                                                                                                         |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `map(mapper)`         | Transforms each item. In the async and parallel flows, a `Promise` the mapper returns is awaited.                                                    |
| `filter(predicate)`   | Keeps the items `predicate` returns a truthy value for. In the async and parallel flows, a `Promise` it returns is awaited.                          |
| `flat(depth?)`        | Flattens nested arrays up to `depth` levels (default `1`). In the parallel flow, the items of different arrays may interleave.                       |
| `flatMap(mapper)`     | Maps each item to an iterable or an iterator and flattens it one level. In the parallel flow, the items of different inner iterables may interleave. |
| `tap(callback)`       | Calls `callback` with each item, for side effects, and passes the item on unchanged. What it returns is ignored and never awaited, in every flow.    |
| `mapPairwise(mapper)` | Calls `mapper(previous, next)` with each pair of consecutive items and yields what it returns: one item fewer than the source.                       |

#### Batching

| Operator           | What it does                                                                                                                                                               |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `batch(predicate)` | Groups items into arrays: `predicate(latest, indexInBatch)` is called after each item is added, and `false` ends the batch, with that item in it. Not after `parallel(n)`. |

### Migrating from removed operators

The operators below are gone: they read the whole source before yielding anything, which is what a resolver does. Use resolvers instead:

| Operator               | Instead                                                                                                                                                                  |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `sorted(compare?)`     | `toSorted(compare?)`, or `toSortedIncrementally`, which sorts as items arrive                                                                                            |
| `reversed()`           | `toReversed()`                                                                                                                                                           |
| `takeLast(count)`      | `toLast(count)`                                                                                                                                                          |
| `chunkBy(keySelector)` | `reduce`, collecting each key's items in a `Map`: `reduce((chunks, item) => chunks.set(keySelector(item), [...(chunks.get(keySelector(item)) ?? []), item]), new Map())` |

To carry on after one, start a new pipeline from its result:

```typescript
const sorted = await Yielded.from(source)
  .awaited()
  .filter((customer) => customer.isActive)
  .toSorted(compare);

const pageItems = Yielded.from(sorted)
  .drop(page * pageSize)
  .take(pageSize)
  .toArray();
```

### Migrating `batch`

`batch`'s predicate gets the latest item and its index in the batch, `(latest, indexInBatch)`, instead of the batch and the item's index among all items. `indexInBatch` counts from `0` in each batch. A size limit `acc => acc.length < n` becomes `(_, i) => i < n - 1`.

`batch` is no longer in the parallel flow. Call `awaited()` first: the items then reach it in the order they finish in.

## API Reference

### Grouping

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

#### `toLast(count)`

Return the last `count` values as an array, oldest first, or all of them if there are fewer. It reads the whole source, holding up to `count` values, and `toLast(0)` returns `[]` without reading it. In the parallel flow, they're the last `count` to finish. It replaces the `takeLast(count)` operator: to carry on after it, start a new pipeline with `Yielded.from(await pipeline.toLast(count))`. See [`toLast` in the docs](https://github.com/jEnbuska/yielded/blob/main/docs/resolvers/toLast.md).

```typescript
Yielded.from([1, 2, 3, 4, 5]).toLast(2);
// => [4, 5]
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

  const sorted = await Yielded.from(getContractors(organizationId), { signal })
    // Allow up to 5 concurrent API calls
    .parallel(5)
    .flatMap(async (contractor) => {
      const customers = await getContractorCustomers(contractor.contractorId, {
        signal,
      });
      return customers.map((customer) => ({
        ...customer,
        contractorId: contractor.contractorId,
      }));
    })
    .filter((customer) => customer.isActive)
    .toSorted(createComparator({ sortBy, sortDirection }));

  // A new pipeline over the sorted array picks the page
  return Yielded.from(sorted)
    .drop(page * pageSize)
    .take(pageSize)
    .toArray();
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

## Contributing

Contributions are welcome! Please read our [Contributing Guide](CONTRIBUTING.md) for details on our code of conduct and the process for submitting pull requests.

## License

MIT © [jEnbuska](https://github.com/jEnbuska)

## Related Resources

- [MDN: Iterator Protocol](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Iteration_protocols)
- [MDN: Iterator Helpers Proposal](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Iterator)
- [TC39 Iterator Helpers Proposal](https://github.com/tc39/proposal-iterator-helpers)
