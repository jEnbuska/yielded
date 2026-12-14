# Yielded

A TypeScript library for lazy pipelines over iterables and async iterables. A pipeline is one call: a source, then the operators it runs through, then a resolver that reads the result.

[![CI](https://img.shields.io/github/actions/workflow/status/jEnbuska/yielded/ci.yml?branch=main&label=CI)](https://github.com/jEnbuska/yielded/actions)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9+-blue.svg)](https://www.typescriptlang.org/)
[![Node](https://img.shields.io/badge/Node.js-22+-green.svg)](https://nodejs.org/)
[![npm](https://img.shields.io/badge/npm-@jenbuska/yielded-red.svg)](https://www.npmjs.com/package/@jenbuska/yielded)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](https://www.npmjs.com/package/@jenbuska/yielded?activeTab=dependencies)

```ts
import { Yielded } from "@jenbuska/yielded";

Yielded(
  [1, 2, 3, 4, 5],
  Yielded.filter((n) => n % 2 === 0),
  Yielded.map((n) => n * 2),
).toArray();
// => [4, 8]
```

## Features

- **Lazy:** nothing is read before a resolver asks for it, and each item goes through the whole pipeline before the next one is read.
- **Sync until you await:** every operator is sync, and `Yielded.await()` is the one place a pipeline waits for a `Promise`.
- **Concurrent where you say so:** `Yielded.parallel(count, …)` keeps up to `count` awaits in flight.
- **Typed without annotations:** each callback gets the type the operator before it gives.
- **Cancelable:** an `AbortSignal` stops a pipeline and closes its source.
- **Zero dependencies.**

## Compatibility

**Node.js:** 22 or newer. CI tests the library on Node.js 22, 24 and 26.

**Browsers:** Chrome 122, Firefox 131 and Safari 18.4 or newer, the first versions with the native `Iterator` object, which a sync pipeline extends. Edge is Chromium-based, so Edge 122 or newer works too. The published bundle is ES2022 syntax with no runtime dependencies, so it needs no extra configuration.

CI runs the browser example ([`examples/react-vite`](examples/react-vite)) with Playwright in its current Chromium, Firefox and WebKit builds, WebKit standing in for Safari. It doesn't test the minimum versions above.

**TypeScript:** the published types use `Iterator`, `Symbol.dispose` and `Symbol.asyncDispose`, which TypeScript declares in the `ESNext` lib, and `AbortSignal` for the `signal` option:

| Environment | `lib`               | `AbortSignal` comes from                          |
| ----------- | ------------------- | ------------------------------------------------- |
| Node.js     | `["ESNext"]`        | `@types/node`, listed in `types` in TypeScript 6+ |
| Browser     | `["ESNext", "DOM"]` | the `DOM` lib                                     |

With `skipLibCheck: true`, TypeScript doesn't check the package's declarations, so an older `lib` such as `["ES2022"]` works too. Both examples are set up that way, and CI type-checks them with TypeScript 5.9.

## Installation

```bash
npm install @jenbuska/yielded
```

## A pipeline

```ts
Yielded(source, ...operators, options?).resolver()
```

- **`source`:** an iterable or an iterator gives a sync pipeline. An async iterable, or a `Promise` of any of them, gives an async one, and so does a `Yielded.await()` or a `Yielded.parallel(count, …)` among the operators.
- **`operators`:** up to 30, each made by a function on `Yielded`, such as `Yielded.map(mapper)`. An operator works in one pipeline only: call `Yielded.map(mapper)` again for the next one.
- **`options`:** optional, and always last: `{ signal }`.
- **A resolver** reads the pipeline and returns a value: the value itself in a sync pipeline, a `Promise` of it in an async one.

### It is lazy

Nothing runs when `Yielded(…)` is called. A resolver asks the last operator for an item, which asks the one before it, back to the source, so only what the result needs is read:

```ts
const seen = [];
function* naturals() {
  for (let n = 1; ; n++) {
    seen.push(n);
    yield n;
  }
}

Yielded(
  naturals(),
  Yielded.map((n) => n * n),
  Yielded.filter((n) => n % 2 === 1),
  Yielded.take(3),
).toArray();
// => [1, 9, 25]
// seen is [1, 2, 3, 4, 5]
```

Once `take(3)` has its three items the source is closed, so a generator's `finally` block runs.

### Only `Yielded.await()` awaits

Every operator is sync. A `Promise` a callback returns is an item like any other, until `Yielded.await()` awaits it. That operator is also what makes a pipeline async:

```ts
Yielded(
  [1, 2],
  Yielded.map(async (n) => n * 2),
).toArray();
// => [Promise, Promise]

await Yielded(
  [1, 2],
  Yielded.map(async (n) => n * 2),
  Yielded.await(),
).toArray();
// => [2, 4]
```

`Yielded.await()` awaits one item at a time, in the source's order.

The callbacks of `filter`, `takeWhile`, `batch` and the resolvers are sync too, so a `Promise` from one of them is not awaited: in a `filter` it is simply truthy. Do the async work in a `map`, await it, then decide:

```ts
await Yielded(
  [1, 2, 3, 4],
  Yielded.map(async (n) => ({ n, keep: await isEven(n) })),
  Yielded.await(),
  Yielded.filter(({ keep }) => keep),
  Yielded.map(({ n }) => n),
).toArray();
// => [2, 4]
```

### `Yielded.parallel(count, …operators)`

Inside the block, each `Yielded.await()` has up to `count` items in flight at once and gives each one on as it settles, so not in the source's order. `count` is an integer from 1 to 50.

```ts
const wait = async (ms) => {
  await sleep(ms);
  return ms;
};

await Yielded(
  [30, 10, 20],
  Yielded.parallel(3, Yielded.map(wait), Yielded.await()),
).toArray();
// => [10, 20, 30]

await Yielded([30, 10, 20], Yielded.map(wait), Yielded.await()).toArray();
// => [30, 10, 20]
```

- The block is one operator made of its own. It makes the pipeline async, with or without an await inside it.
- The awaits inside it are what run concurrently: every other operator in it runs as it would outside.
- The block reads its next item while others are in flight, and an item that has settled is given on once that read is back. Only a slow async source makes that noticeable.
- Each `Yielded.await()` in a block has its own `count`, and the source is read up to `count` items ahead.
- When an item rejects, the resolver rejects with that error, the source is closed and no further item is started.

### Stopping with a signal

```ts
const controller = new AbortController();

const running = Yielded(
  [1, 2, 3, 4],
  Yielded.map(async (n) => {
    await sleep(50);
    return n;
  }),
  Yielded.await(),
  { signal: controller.signal },
).toArray();

setTimeout(() => controller.abort(), 60);

try {
  await running;
} catch (error) {
  error === controller.signal.reason;
  // => true
  error.name;
  // => "AbortError"
}
```

- An async pipeline rejects with the signal's `reason` once what it is awaiting has settled, and closes its source. It doesn't interrupt an item that is running, and gives nothing on after the abort. To stop the work itself, give the same signal to what the callback calls, such as `fetch`.
- A sync pipeline throws the `reason` at its next read, and closes its source.
- A signal that is aborted already stops the pipeline before it reads anything.

### The pipeline is an iterator

A sync pipeline is its own iterator and an async one its own async iterator, so `for…of` and `for await…of` read them, and leaving the loop early closes the source:

```ts
for (const n of Yielded([1, 2, 3], Yielded.map((n) => n * 2))) {
  // 2, then 4, then 6
}

for await (const n of Yielded([1, 2], Yielded.await())) {
  // 1, then 2
}
```

Both also have `next()`, `return()`, and `[Symbol.dispose]` or `[Symbol.asyncDispose]` for `using`. An async pipeline runs one call at a time, in the order they were made, so a `return()` waits for the `next()` that is running.

## Operators

| Operator                      | Gives                                                                           | Example                                                              |
| ----------------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `map(mapper)`                 | what `mapper(item, index)` returns                                              | `map((n) => n * 2)` over `[1, 2]` gives `2, 4`                       |
| `filter(predicate)`           | the items `predicate(item, index)` is truthy for; a type guard narrows the type | `filter((n) => n > 1)` over `[1, 2]` gives `2`                       |
| `tap(callback)`               | every item unchanged, after calling `callback(item, index)`                     | `tap(console.log)`                                                   |
| `take(count)`                 | the first `count` items, then closes the source                                 | `take(2)` over `[1, 2, 3]` gives `1, 2`                              |
| `takeWhile(predicate)`        | items until `predicate(item, index)` is falsy, then closes the source           | `takeWhile((n) => n < 3)` over `[1, 2, 3, 1]` gives `1, 2`           |
| `drop(count)`                 | every item after the first `count`                                              | `drop(1)` over `[1, 2, 3]` gives `2, 3`                              |
| `dropLast(count)`             | every item but the last `count`; it holds `count` items back                    | `dropLast(1)` over `[1, 2, 3]` gives `1, 2`                          |
| `flat(depth?)`                | the items of each item that is an array, `depth` levels deep (1 by default)     | `flat()` over `[[1, 2], [3, [4]]]` gives `1, 2, 3, [4]`              |
| `flatMap(mapper)`             | each item of the iterable or iterator `mapper(item, index)` returns             | `flatMap((n) => [n, n * 10])` over `[1, 2]` gives `1, 10, 2, 20`     |
| `mapPairwise(mapper)`         | what `mapper(previous, next)` returns for each item and the one before it       | `mapPairwise((a, b) => b - a)` over `[1, 2, 4]` gives `1, 2`         |
| `batch(predicate)`            | arrays of items; a falsy `predicate(group, next, index)` starts a new group     | `batch((group) => group.length < 2)` over `[1, 2, 3]`: `[1, 2], [3]` |
| `await()`                     | each item awaited: `Promise<T>` in, `T` out; the pipeline is async from here    | see above                                                            |
| `parallel(count, …operators)` | what its operators give, with their awaits running up to `count` at a time      | see above                                                            |

Every one is a function on `Yielded`: `Yielded.map(mapper)`, `Yielded.await()`.

- A count that isn't a number from 0 up throws a `RangeError`, and a callback that isn't a function a `TypeError`, when `Yielded(…)` is called.
- `flatMap`'s mapper must return an iterable or an iterator. A string or a plain value throws a `TypeError`.

## Resolvers

Each reads the pipeline and returns a value, as a `Promise` in an async pipeline. The examples are over `Yielded([3, 1, 2])` unless they say otherwise.

| Resolver                          | Returns                                                                                 | Example                                    |
| --------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------ |
| `toArray()`                       | every item, in an array                                                                 | `[3, 1, 2]`                                |
| `toSet()`                         | every distinct item, in a `Set`                                                         | `Set {3, 1, 2}`                            |
| `toSorted(compare?)`              | every item, sorted as `Array.prototype.sort` sorts, once all are read                   | `toSorted((a, b) => a - b)` is `[1, 2, 3]` |
| `toSortedIncrementally(compare?)` | the same result, kept sorted as each item arrives                                       | `[1, 2, 3]`                                |
| `toReversed()`                    | every item, last first                                                                  | `[2, 1, 3]`                                |
| `toLast(count)`                   | the last `count` items, holding no more than `count` at a time                          | `toLast(2)` is `[1, 2]`                    |
| `first(defaultValue?)`            | the first item, or the default value (`undefined` without one); closes the source there | `3`                                        |
| `last(defaultValue?)`             | the last item, or the default value                                                     | `2`                                        |
| `find(predicate)`                 | the first item `predicate` is truthy for, or `undefined`; closes the source there       | `find((n) => n < 3)` is `1`                |
| `some(predicate)`                 | whether `predicate` is truthy for any item; closes the source there                     | `some((n) => n > 2)` is `true`             |
| `every(predicate)`                | whether `predicate` is truthy for every item; stops at the first it isn't               | `every((n) => n > 2)` is `false`           |
| `count()`                         | how many items there are                                                                | `3`                                        |
| `sumBy(selector)`                 | the sum of `selector(item, index)`                                                      | `sumBy((n) => n)` is `6`                   |
| `minBy(selector, defaultValue?)`  | the item with the smallest `selector(item, index)`, the first of equal ones             | `minBy((n) => n)` is `1`                   |
| `maxBy(selector, defaultValue?)`  | the item with the largest `selector(item, index)`, the first of equal ones              | `maxBy((n) => n)` is `3`                   |
| `groupBy(keySelector, groups?)`   | the items by key, in an object without a prototype; every key in `groups` is there      | see below                                  |
| `reduce(reducer, initialValue?)`  | the items folded into one value; without an initial value the first item starts it      | `reduce((acc, n) => acc + n)` is `6`       |
| `forEach(callback)`               | nothing; calls `callback(item, index)` for each item                                    |                                            |
| `consume()`                       | nothing; reads the pipeline to its end                                                  |                                            |

- `minBy`, `maxBy` and `reduce` throw a `TypeError` on an empty pipeline when no default or initial value was given.
- A resolver's callback is sync, like an operator's.

```ts
Yielded([1, 2, 3, 4, 5]).groupBy((n) => (n % 2 === 0 ? "even" : "odd"));
// => { odd: [1, 3, 5], even: [2, 4] }

Yielded([1, 3]).groupBy((n) => (n % 2 === 0 ? "even" : "odd"), ["even"]);
// => { even: [], odd: [1, 3] }
```

## Errors

An error a callback or a source throws, or a `Promise` rejects with at `Yielded.await()`, reaches the caller from the resolver: thrown in a sync pipeline, as a rejection in an async one. The source is closed, and nothing more is read.

## Writing an operator

An operator is a sync generator. It yields a message that says what it needs next, and gets the next item back:

| Field           | Meaning                                                                                                                                                    |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `more: true`    | read the next item from the source and give it to me                                                                                                       |
| `more: false`   | take my `output` and resume me without reading                                                                                                             |
| `output`        | `{ value }`: one item for the next operator                                                                                                                |
| `awaited: true` | await my `output` before giving it on. In the first message it also makes the pipeline async                                                               |
| `end: true`     | give me `Yielded.END` when the source ends, instead of closing me                                                                                          |
| `wait`          | a `Promise`: await it and resume me with what it resolves to, reading and giving on nothing. Only for an operator whose first message says `awaited: true` |

It is finished when it returns, and its first `yield` comes before any item is read.

```ts
import { Yielded, type IYieldedOperator } from "@jenbuska/yielded";

function* everyOther<T>(): IYieldedOperator<T> {
  let next = yield { more: true, awaited: false };
  while (true) {
    next = yield { more: true, awaited: false, output: { value: next } };
    next = yield { more: true, awaited: false };
  }
}

Yielded(["a", "b", "c", "d", "e"], everyOther()).toArray();
// => ["a", "c", "e"]
```

## Migrating from the method chain

Earlier versions chained methods on `Yielded.from(source)`. The operators and resolvers have the same names; what changed is where they go and who awaits.

| Before                                  | Now                                                                        |
| --------------------------------------- | -------------------------------------------------------------------------- |
| `Yielded.from(source).map(f).toArray()` | `Yielded(source, Yielded.map(f)).toArray()`                                |
| `Yielded.from(source, { signal })`      | `Yielded(source, …operators, { signal })`                                  |
| `.awaited().map(asyncFn)`               | `Yielded.map(asyncFn), Yielded.await()`                                    |
| `.awaited().filter(asyncPredicate)`     | `map` to the answer, `Yielded.await()`, then a sync `filter` (see above)   |
| `.parallel(3).map(asyncFn)`             | `Yielded.parallel(3, Yielded.map(asyncFn), Yielded.await())`               |
| an async callback in an async resolver  | await the values with `Yielded.await()` first; resolver callbacks are sync |

## Contributing

Contributions are welcome! Please read our [Contributing Guide](CONTRIBUTING.md) for details on our code of conduct and the process for submitting pull requests.

## License

MIT © [jEnbuska](https://github.com/jEnbuska)

## Related Resources

- [MDN: Iteration protocols](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Iteration_protocols)
- [MDN: Generator](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Generator)
