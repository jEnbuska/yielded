# Yielded

A TypeScript library for lazy async pipelines, over sync and async sources alike. A pipeline is one call: a source, then the operators it runs through, then a resolver that reads it and gives a `Promise` of the result.

[![CI](https://img.shields.io/github/actions/workflow/status/jEnbuska/yielded/ci.yml?branch=main&label=CI)](https://github.com/jEnbuska/yielded/actions)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9+-blue.svg)](https://www.typescriptlang.org/)
[![Node](https://img.shields.io/badge/Node.js-22+-green.svg)](https://nodejs.org/)
[![npm](https://img.shields.io/badge/npm-@jenbuska/yielded-red.svg)](https://www.npmjs.com/package/@jenbuska/yielded)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](https://www.npmjs.com/package/@jenbuska/yielded?activeTab=dependencies)

```ts
import { Yielded } from "@jenbuska/yielded";

const loadUser = async (id) => ({ id, active: id !== 2 });

await Yielded(
  [1, 2, 3],
  Yielded.concurrent(2, Yielded.resolve(Yielded.map(loadUser))),
  Yielded.filter((user) => user.active),
  Yielded.map((user) => user.id),
).toArray();
// => [1, 3]
```

## Features

- **Lazy:** nothing is read before a resolver asks for it, and each item goes through the whole pipeline before the next one is read.
- **Awaits where you say so:** `Yielded.resolve(operator)` awaits what that operator's callback returns. Nothing else awaits an item.
- **Concurrent where you say so:** `Yielded.concurrent(count, …)` runs any operators on up to `count` items at once.
- **Typed without annotations:** each callback gets the type the operator before it gives.
- **Cancelable:** an `AbortSignal` stops a pipeline and closes its source.
- **Zero dependencies.**

## Compatibility

**Node.js:** 22 or newer. CI tests the library on Node.js 22, 24 and 26.

**Browsers:** Chrome 122, Firefox 131 and Safari 18.4 or newer, the first versions with the native `Iterator` object, which `flatMap` uses. Edge is Chromium-based, so Edge 122 or newer works too. The published bundle is ES2022 syntax with no runtime dependencies, so it needs no extra configuration.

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

- **`source`:** an iterable, an iterator, an async iterable, or a `Promise` of any of them.
- **`operators`:** up to 30, each made by a function on `Yielded`, such as `Yielded.map(mapper)`. One kept in a variable can be used in any number of pipelines.
- **`options`:** optional, and always last: `{ signal }`.
- **A resolver** reads the pipeline and returns a `Promise` of its result, whatever the source is. For work with nothing to await, the native [iterator helpers](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Iterator) are sync and faster.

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

await Yielded(
  naturals(),
  Yielded.map((n) => n * n),
  Yielded.filter((n) => n % 2 === 1),
  Yielded.take(3),
).toArray();
// => [1, 9, 25]
// seen is [1, 2, 3, 4, 5]
```

Once `take(3)` has its three items the source is closed, so a generator's `finally` block runs.

When you don't know how many items you need, `takeWhile` stops at the first one you don't want. Over a source in order, such as a history with the newest first, the rest is never read:

```ts
async function* commits() {
  yield { sha: "d4e", message: "Fix a typo" };
  yield { sha: "c3d", message: "Add a resolver" };
  yield { sha: "b2c", message: "Release 1.2.0" };
  yield { sha: "a1b", message: "Never read" };
}
const lastRelease = "b2c";

await Yielded(
  commits(),
  Yielded.takeWhile((commit) => commit.sha !== lastRelease),
  Yielded.map((commit) => commit.message),
).toArray();
// => ["Fix a typo", "Add a resolver"]
```

### `Yielded.resolve(operator)` awaits

A `Promise` a callback returns is an item like any other. `Yielded.resolve(operator)` is the same operator with its callback's `Promise`s awaited:

```ts
await Yielded(
  [1, 2],
  Yielded.map(async (n) => n * 2),
).toArray();
// => [Promise, Promise]

await Yielded(
  [1, 2],
  Yielded.resolve(Yielded.map(async (n) => n * 2)),
).toArray();
// => [2, 4]
```

It awaits the answer of a predicate too, so it works around `filter`, `takeWhile`, `batch` and `tap` as well:

```ts
await Yielded(
  [1, 2, 3, 4],
  Yielded.resolve(Yielded.filter(async (n) => isEven(n))),
).toArray();
// => [2, 4]
```

- It awaits one item at a time, in the source's order.
- Without it, a `Promise` from a predicate is not awaited: in a `filter` it is simply truthy.
- The resolvers' callbacks are never awaited.

### `Yielded.concurrent(count, …operators)`

Runs its operators on up to `count` items at once, and gives each item on as it's ready, so not in the source's order. `count` is an integer from 1 to 50.

```ts
const wait = async (ms) => {
  await sleep(ms);
  return ms;
};

await Yielded(
  [30, 10, 20],
  Yielded.concurrent(3, Yielded.resolve(Yielded.map(wait))),
).toArray();
// => [10, 20, 30]

await Yielded([30, 10, 20], Yielded.resolve(Yielded.map(wait))).toArray();
// => [30, 10, 20]
```

The block runs up to `count` copies of its operators, each with one item at a time. While one copy waits in a `Yielded.resolve(…)`, the next copy reads the next item. An item that is ready is always given on before another is read, and once `count` items are running, the block waits until one is ready or left out. Any operator can run in it, an async predicate included:

```ts
await Yielded(
  [30, 10, 20],
  Yielded.concurrent(
    3,
    Yielded.resolve(Yielded.filter(async (ms) => (await wait(ms)) !== 20)),
  ),
).toArray();
// => [10, 30]
```

- **Each copy remembers only its own items.** So `take`, `takeWhile`, `drop`, `dropLast`, `batch`, `mapPairwise` and a callback's `index` count per copy: a `take(2)` in a block of 3 can give 6 items. Put them before or after the block to count all of the items. `takeWhile` goes before it: after the block the items come in the order they're ready, so it could stop too early.
- One that isn't in a `Yielded.resolve(…)` is not awaited, as outside the block. With nothing to await, every item goes through the first copy.
- `count` is for the whole block, however many `Yielded.resolve(…)`s are in it, and the source is read up to `count` items ahead.
- The block reads its next item while others are in flight, and an item that has settled is given on once that read is back. Only a slow async source makes that noticeable.
- When an item rejects, the items that were ready before it are given on first. Then the resolver rejects with that error, the source is closed and no further item is started.

### Stopping with a signal

```ts
const controller = new AbortController();

const running = Yielded(
  [1, 2, 3, 4],
  Yielded.resolve(
    Yielded.map(async (n) => {
      await sleep(50);
      return n;
    }),
  ),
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

- The pipeline rejects with the signal's `reason` at once, whatever it is awaiting, and closes its source. No callback is called after the abort, in a `Yielded.concurrent(count, …)` block either.
- A callback that is running goes on in the background, and what it gives is dropped. To stop the work itself, give the same signal to what the callback calls, such as `fetch`.
- It doesn't wait for the source to close: an async source that is in the middle of a read closes once that read is done.
- A signal that is aborted already stops the pipeline before it reads anything.

### The pipeline is an async iterator

`for await…of` reads a pipeline, and leaving the loop early closes the source:

```ts
for await (const n of Yielded([1, 2, 3], Yielded.map((n) => n * 2))) {
  // 2, then 4, then 6
}
```

It also has `next()`, `return()`, and `[Symbol.asyncDispose]` for `await using`. One call runs at a time, in the order they were made, so a `return()` waits for the `next()` that is running.

## Operators

| Operator                        | Gives                                                                           | Example                                                              |
| ------------------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `map(mapper)`                   | what `mapper(item, index)` returns                                              | `map((n) => n * 2)` over `[1, 2]` gives `2, 4`                       |
| `filter(predicate)`             | the items `predicate(item, index)` is truthy for; a type guard narrows the type | `filter((n) => n > 1)` over `[1, 2]` gives `2`                       |
| `tap(callback)`                 | every item unchanged, after calling `callback(item, index)`                     | `tap(console.log)`                                                   |
| `take(count)`                   | the first `count` items, then closes the source                                 | `take(2)` over `[1, 2, 3]` gives `1, 2`                              |
| `takeWhile(predicate)`          | items until `predicate(item, index)` is falsy, then closes the source           | `takeWhile((n) => n < 3)` over `[1, 2, 3, 1]` gives `1, 2`           |
| `drop(count)`                   | every item after the first `count`                                              | `drop(1)` over `[1, 2, 3]` gives `2, 3`                              |
| `dropLast(count)`               | every item but the last `count`; it holds `count` items back                    | `dropLast(1)` over `[1, 2, 3]` gives `1, 2`                          |
| `flat(depth?)`                  | the items of each item that is an array, `depth` levels deep (1 by default)     | `flat()` over `[[1, 2], [3, [4]]]` gives `1, 2, 3, [4]`              |
| `flatMap(mapper)`               | each item of the iterable or iterator `mapper(item, index)` returns             | `flatMap((n) => [n, n * 10])` over `[1, 2]` gives `1, 10, 2, 20`     |
| `mapPairwise(mapper)`           | what `mapper(previous, next)` returns for each item and the one before it       | `mapPairwise((a, b) => b - a)` over `[1, 2, 4]` gives `1, 2`         |
| `batch(predicate)`              | arrays of items; a falsy `predicate(group, next, index)` starts a new group     | `batch((group) => group.length < 2)` over `[1, 2, 3]`: `[1, 2], [3]` |
| `resolve(operator)`             | what the operator gives, with its callback's `Promise`s awaited                 | see above                                                            |
| `concurrent(count, …operators)` | what its operators give, run on up to `count` items at once                     | see above                                                            |

Every one is a function on `Yielded`: `Yielded.map(mapper)`, `Yielded.take(count)`.

- A count that isn't a number from 0 up throws a `RangeError`, and a callback that isn't a function a `TypeError`, when `Yielded(…)` is called.
- `flatMap`'s mapper must return an iterable or an iterator. A string or a plain value rejects with a `TypeError`.

## Resolvers

Each reads the pipeline and returns a `Promise` of its result. The examples are over `Yielded([3, 1, 2])` unless they say otherwise.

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

- `minBy`, `maxBy` and `reduce` reject with a `TypeError` on an empty pipeline when no default or initial value was given.
- A resolver's callback is sync: a `Promise` it returns is not awaited.

```ts
await Yielded([1, 2, 3, 4, 5]).groupBy((n) => (n % 2 === 0 ? "even" : "odd"));
// => { odd: [1, 3, 5], even: [2, 4] }

await Yielded([1, 3]).groupBy((n) => (n % 2 === 0 ? "even" : "odd"), ["even"]);
// => { even: [], odd: [1, 3] }
```

## Errors

An error a callback or a source throws, or a `Promise` rejects with in a `Yielded.resolve(…)`, is what the resolver rejects with. The source is closed, and nothing more is read. An invalid argument to `Yielded(…)` or to an operator throws at once, when `Yielded(…)` is called.

## Writing an operator

An operator is a sync generator function, which a pipeline starts. It yields a message that says what it needs next:

| Message                     | Meaning                                                                                                                                       |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `{ type: "READ" }`          | read the next item; the `yield` gives it back                                                                                                 |
| `{ type: "WRITE", data }`   | give `data` to the next operator, and go on once that one asks for more                                                                       |
| `{ type: "TAP", data }`     | `data` is what a callback returned; the `yield` gives it back as it is, or what it resolves to when the operator is in a `Yielded.resolve(…)` |
| `{ type: "RESOLVE", data }` | await `data`; the `yield` gives back what it resolves to                                                                                      |

Everything it gives, it yields. It is finished when it returns, and the source is closed then; a value it returns is ignored. Anything else it yields, or a bare `yield`, rejects the pipeline with a `TypeError`.

```ts
import { Yielded, type IYieldedOperator } from "@jenbuska/yielded";

function* everyOther<T>(): IYieldedOperator<T> {
  while (true) {
    const data = yield { type: "READ" };
    yield { type: "WRITE", data };
    yield { type: "READ" };
  }
}

await Yielded(["a", "b", "c", "d", "e"], everyOther).toArray();
// => ["a", "c", "e"]
```

Pass the function itself, not a call of it. One that takes arguments goes in a function that calls it:

```ts
function* repeat<T>(times: number): IYieldedOperator<T> {
  while (true) {
    const data = yield { type: "READ" };
    for (let n = 0; n < times; n++) yield { type: "WRITE", data };
  }
}

await Yielded(["a", "b"], () => repeat(2)).toArray();
// => ["a", "a", "b", "b"]
```

Its code up to the first `yield` runs when `Yielded(…)` is called, so that's the place to check its arguments.

When the source ends, the generator is returned at its `READ`, so a `finally` block is where it gives what it still holds. When the source or a later operator fails, the error is thrown at its `yield` instead:

```ts
function* withTotal(): IYieldedOperator<number> {
  let total = 0;
  try {
    while (true) {
      const data = yield { type: "READ" };
      total += data;
      yield { type: "WRITE", data };
    }
  } finally {
    yield { type: "WRITE", data: total };
  }
}

await Yielded([1, 2, 3], withTotal).toArray();
// => [1, 2, 3, 6]
```

That `finally` block runs when the operator's own code throws, too, for example a callback it calls. What it yields then goes on before the error, so clear what it holds in a `catch` if that shouldn't happen.

## Migrating from the method chain

Earlier versions chained methods on `Yielded.from(source)`. The operators and resolvers have the same names; what changed is where they go and who awaits.

| Before                                  | Now                                                                           |
| --------------------------------------- | ----------------------------------------------------------------------------- |
| `Yielded.from(source).map(f).toArray()` | `await Yielded(source, Yielded.map(f)).toArray()`                             |
| `Yielded.from(source, { signal })`      | `Yielded(source, …operators, { signal })`                                     |
| `.awaited().map(asyncFn)`               | `Yielded.resolve(Yielded.map(asyncFn))`                                       |
| `.awaited().filter(asyncPredicate)`     | `Yielded.resolve(Yielded.filter(asyncPredicate))`                             |
| `.parallel(3).map(asyncFn)`             | `Yielded.concurrent(3, Yielded.resolve(Yielded.map(asyncFn)))`                |
| a sync pipeline's result                | always a `Promise`: `await` it                                                |
| `for…of` over a sync pipeline           | `for await…of`                                                                |
| an async callback in an async resolver  | await the values in a `Yielded.resolve(…)` first; resolver callbacks are sync |

## Contributing

Contributions are welcome! Please read our [Contributing Guide](CONTRIBUTING.md) for details on our code of conduct and the process for submitting pull requests.

## License

MIT © [jEnbuska](https://github.com/jEnbuska)

## Related Resources

- [MDN: Iteration protocols](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Iteration_protocols)
- [MDN: Generator](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Generator)
