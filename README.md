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
  Yielded.map(loadUser),
  Yielded.filter((user) => user.active),
  Yielded.map((user) => user.id),
  { concurrent: 2 },
).toArray();
// => [1, 3]
```

## Features

- **Lazy:** nothing is read before a resolver asks for it, and each item goes through the whole pipeline before the next one is read.
- **Awaits for you:** a `Promise` an operator's callback returns is awaited before the next operator gets it.
- **Concurrent where you say so:** `Yielded(source, …operators, { concurrent })` runs the operators on several items at once and gives the same items in the same order as one at a time. `{ concurrent: [count, order] }` lets items overtake each other.
- **Reusable:** a composed operator has a name, and works in any pipeline.
- **Typed without annotations:** each callback gets the type the operator before it gives.
- **Cancelable:** an `AbortSignal` stops a pipeline and closes its source.
- **Zero dependencies.**

## Compatibility

**Node.js:** 22 or newer. CI tests the library on Node.js 22, 24 and 26.

**Browsers:** Chrome 122, Firefox 131 and Safari 18.4 or newer, the first versions with the native `Iterator` object, which the library uses. Edge is Chromium-based, so Edge 122 or newer works too. The published bundle is ES2022 syntax with no runtime dependencies, so it needs no extra configuration.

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

- **`source`:** an iterable, an iterator or an async iterable. A `Promise` of one is not a source: `await` it first.
- **`operators`:** up to 30, each made by a function on `Yielded`, such as `Yielded.map(mapper)`. One kept in a variable can be used in any number of pipelines.
- **`options`:** optional, and always last: `{ concurrent, signal }`.
- **A resolver** reads the pipeline and returns a `Promise` of its result, whatever the source is. For work with nothing to await, the native [iterator helpers](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Iterator) are sync and faster.

### It is lazy

No item is read and no callback runs when `Yielded(…)` is called: it checks its arguments and opens the source. A resolver asks the last operator for an item, which asks the one before it, back to the source, so only what the result needs is read:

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

### A callback's `Promise` is awaited

A `Promise` an operator's callback returns is awaited before the next operator gets it, so no operator is given a `Promise`:

```ts
await Yielded(
  [1, 2],
  Yielded.map(async (n) => n * 2),
  Yielded.map((n) => n + 1),
).toArray();
// => [3, 5]
```

The answer of `filter`'s predicate is awaited too, and so is what the callback of `tap` returns:

```ts
await Yielded(
  [1, 2, 3, 4],
  Yielded.filter(async (n) => isEven(n)),
).toArray();
// => [2, 4]
```

- One item is awaited at a time, in the source's order, unless `{ concurrent }` says otherwise (below).
- A `Promise` among the source's items is awaited too. So is one that the mapper of `flatMap` returns, one among the items it gives, and one in an array that `flat` flattens.
- A value that isn't a `Promise` goes on at once.
- The predicates of `takeWhile` and `batch` are awaited too. Each is asked about one item at a time, whatever `{ concurrent }` says.
- The resolvers' callbacks are not awaited either, and one that returns a `Promise` is a type error.

### `Yielded.compose(…operators)`

Makes one operator of several, so that you can name a part of a pipeline and use it again:

```ts
const shortWords = Yielded.compose(
  Yielded.map((word: string) => word.trim()),
  Yielded.filter((word) => word.length < 5),
);

await Yielded([" tea ", " coffee "], shortWords).toArray();
// => ["tea"]
await Yielded(["milk ", "sugar"], shortWords).toArray();
// => ["milk"]
```

It is a name for its operators and nothing more: a pipeline runs them as if they were written out in it. So it takes no options, and how many items are in work at once is the pipeline's `concurrent` (below).

It starts from the beginning in every pipeline, so a `take(3)` in it counts anew each time. For one that takes arguments, write a function that returns it:

```ts
const startingWith = (letter: string) =>
  Yielded.compose(
    Yielded.filter((word: string) => word.startsWith(letter)),
    Yielded.map((word) => word.toUpperCase()),
  );

await Yielded(["tea", "milk", "toast"], startingWith("t")).toArray();
// => ["TEA", "TOAST"]
```

### `{ concurrent }` runs several items at once

With `{ concurrent: count }` as its last argument, a pipeline works on up to `count` items at once. It gives the items it gives with one item at a time, in the same order, only sooner. An error can come where one item at a time has none (below). `count` is an integer from 1, the default, to 50.

```ts
const wait = async (ms) => {
  await sleep(ms);
  return ms;
};

// The three waits run at once: about 30 ms, where one at a time takes 60.
await Yielded([30, 10, 20], Yielded.map(wait), {
  concurrent: 3,
}).toArray();
// => [30, 10, 20]
```

Several items can be in the same operator at once, but none goes on to the next operator before an earlier one. So an operator that remembers something, such as `take`, `drop` or a callback's `index`, works as it does with one item at a time, an async predicate included:

```ts
const isWanted = async (ms) => (await wait(ms)) !== 20;

await Yielded(
  [30, 10, 20, 5],
  Yielded.filter(isWanted),
  Yielded.map((ms, index) => `${index}: ${ms}`),
  { concurrent: 4 },
).toArray();
// => ["0: 30", "1: 10", "2: 5"]
```

`batch` and `takeWhile` need more than that: their items one at a time. `batch` asks its predicate about the group so far, and `takeWhile` stops at the first item to fail, so an item can't get to them before the one ahead of it is done. So only one of each runs, whatever the count and the order (below), in a composed operator too, while the operators around them work on several items:

```ts
await Yielded(
  [30, 10, 20, 5],
  Yielded.map(wait),
  Yielded.batch((group) => group.length < 2),
  { concurrent: 4 },
).toArray();
// => [[30, 10], [20, 5]]
```

- `count` is for the whole pipeline, however many of its operators await something: it never has more than `count` of their callbacks running at once, and the source is read up to `count` items ahead.
- The work furthest down the pipeline always goes on first. So an item that can go out does so at once, even while the source, or an operator before it, is still working on the next one.
- An item that rejects stops the pipeline: the resolver rejects with that error, the source is closed and no further item is started. Items that are still in work then are not given, the ones before it included.
- A slow item holds back the ones after it. When their order doesn't matter, an order after the count lets them through.

The pipeline works ahead, so the item that rejects can be one that one item at a time never reaches:

```ts
const load = async (n) => {
  await sleep(n === 3 ? 5 : 20);
  if (n === 3) throw new Error("three");
  return n;
};

await Yielded([1, 2, 3, 4], Yielded.map(load), Yielded.take(2)).toArray();
// => [1, 2]

await Yielded([1, 2, 3, 4], Yielded.map(load), Yielded.take(2), {
  concurrent: 3,
}).toArray();
// rejects with Error: three
```

### `concurrent: [count, order]` says which items may overtake which

When several items are in work at once, a quick one could overtake a slow one. An order after the count says where that is allowed. A step is an operator, and a count alone is the same as `[count, "many-per-step"]`. A count of 1 is one item at a time, whatever the order: nothing is there to overtake.

| Order                       | Inside                                                                             | Out                   |
| --------------------------- | ---------------------------------------------------------------------------------- | --------------------- |
| `"many-per-step"` (default) | several can be in one operator, but none goes on to the next before an earlier one | in the source's order |
| `"one-per-step"`            | each operator has one item at a time, as on an assembly line                       | in the source's order |
| `"unordered"`               | any item can overtake any other                                                    | as they're ready      |

```ts
await Yielded([30, 10, 20], Yielded.map(wait), {
  concurrent: [3, "unordered"],
}).toArray();
// => [10, 20, 30]
```

- **`"many-per-step"`** gives every operator the items in the source's order.
- **`"one-per-step"`** gives every operator the items in order, as `"many-per-step"` does, and each of them one at a time. It works on as many items as there are operators that wait for something, so one slow operator alone gets no faster, and a count above the number of operators changes nothing. A lower one makes it fewer.
- **`"unordered"`** gives each item on as soon as it's ready, so no item waits for another. An error comes after the items that were ready before it. An operator then sees the items in the order they get to it. What it remembers is still shared, so a `take(2)` gives 2 items, the first two to get to it, and a callback's `index` counts all of them. So one that depends on the order, such as `dropLast` or `mapPairwise`, works on the items as they get to it. So do `batch` and `takeWhile`: a group has the items that arrived one after another, and `takeWhile` stops at the first item to fail that gets to it.
- An options object kept in a variable needs `as const`, so that TypeScript reads `[3, "unordered"]` as a count and an order: `const options = { concurrent: [3, "unordered"] } as const`.

### Stopping with a signal

```ts
const controller = new AbortController();

const running = Yielded(
  [1, 2, 3, 4],
  Yielded.map(async (n) => {
    await sleep(50);
    return n;
  }),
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

- The pipeline rejects with the signal's `reason` at once, whatever it is awaiting, and closes its source. No callback is called after the abort, in a concurrent one either.
- A callback that is running goes on in the background, and what it gives is dropped. To stop the work itself, give the same signal to what the callback calls, such as `fetch`.
- It doesn't wait for the source to close: an async source that is in the middle of a read closes once that read is done.
- That holds while the pipeline is closing too: a resolver that has its answer and waits for the source to close rejects with the signal's `reason`. Once the pipeline has closed, an abort changes nothing.
- A reader that leaves its `for await` loop after an abort leaves without an error, as with Node's own iterators that take a signal. Reading on is what rejects.
- A signal that is aborted already stops the pipeline before it reads anything.

### The pipeline is an async iterator

`for await…of` reads a pipeline, and leaving the loop early closes the source:

```ts
for await (const n of Yielded([1, 2, 3], Yielded.map((n) => n * 2))) {
  // 2, then 4, then 6
}
```

It also has `next()`, `return()`, and `[Symbol.asyncDispose]` for `await using`. One call runs at a time, in the order they were made, so a `return()` waits for the `next()` that is running.

### A pipeline is read once

A second resolver or a second `for await` loop rejects with a `TypeError`, whether the first one read the pipeline to its end or stopped early. So does one that starts while another is still reading. To read the source again, call `Yielded(…)` again:

```ts
const doubled = () =>
  Yielded(
    [1, 2, 3],
    Yielded.map((n) => n * 2),
  );

const pipeline = doubled();
await pipeline.toArray();
// => [2, 4, 6]
await pipeline.toArray();
// rejects with a TypeError: the pipeline was already read

await doubled().first();
// => 2
```

- The read begins with the first `next()` or `return()`, whoever calls it. So a pipeline you read by hand with `pipeline.next()` is read by hand to its end: a resolver or a `for await` loop for the rest rejects.
- Taking the iterator by hand with `pipeline[Symbol.asyncIterator]()` and looping over it works, since nothing was read in between.

## Operators

| Operator               | Gives                                                                               | Example                                                              |
| ---------------------- | ----------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `map(mapper)`          | what `mapper(item, index)` returns                                                  | `map((n) => n * 2)` over `[1, 2]` gives `2, 4`                       |
| `filter(predicate)`    | the items `predicate(item, index)` is truthy for; a type guard narrows the type     | `filter((n) => n > 1)` over `[1, 2]` gives `2`                       |
| `tap(callback)`        | every item unchanged, after calling `callback(item, index)`                         | `tap(console.log)`                                                   |
| `take(count)`          | the first `count` items, then closes the source                                     | `take(2)` over `[1, 2, 3]` gives `1, 2`                              |
| `takeWhile(predicate)` | items until `predicate(item, index)` is falsy, then closes the source               | `takeWhile((n) => n < 3)` over `[1, 2, 3, 1]` gives `1, 2`           |
| `drop(count)`          | every item after the first `count`                                                  | `drop(1)` over `[1, 2, 3]` gives `2, 3`                              |
| `dropLast(count)`      | every item but the last `count`; it holds `count` items back                        | `dropLast(1)` over `[1, 2, 3]` gives `1, 2`                          |
| `flat(depth?)`         | the items of each item that is an array, `depth` levels deep (1 by default)         | `flat()` over `[[1, 2], [3, [4]]]` gives `1, 2, 3, [4]`              |
| `flatMap(mapper)`      | each item of the iterable or iterator, sync or async, `mapper(item, index)` returns | `flatMap((n) => [n, n * 10])` over `[1, 2]` gives `1, 10, 2, 20`     |
| `mapPairwise(mapper)`  | what `mapper(previous, next)` returns for each item and the one before it           | `mapPairwise((a, b) => b - a)` over `[1, 2, 4]` gives `1, 2`         |
| `batch(predicate)`     | arrays of items; a falsy `predicate(group, next, index)` starts a new group         | `batch((group) => group.length < 2)` over `[1, 2, 3]`: `[1, 2], [3]` |
| `compose(…operators)`  | what its operators give, one after another                                          | see above                                                            |

Every one is a function on `Yielded`: `Yielded.map(mapper)`, `Yielded.take(count)`.

- A count that isn't a number from 0 up throws a `RangeError`, and a callback that isn't a function a `TypeError`, at once.
- `flatMap`'s mapper must return an iterable or an iterator, sync or async, or a `Promise` of one: an array, a generator and an async generator all do. Every `Promise` on the way is awaited. A string or a plain value rejects with a `TypeError`.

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
- `minBy` and `maxBy` reject with a `TypeError` when `selector` gives `NaN` for an item, whether or not a default value was given: nothing is smaller or larger than `NaN`.
- A resolver's callback is sync: one that returns a `Promise` is a type error, and the `Promise` is not awaited.

```ts
await Yielded([1, 2, 3, 4, 5]).groupBy((n) => (n % 2 === 0 ? "even" : "odd"));
// => { odd: [1, 3, 5], even: [2, 4] }

await Yielded([1, 3]).groupBy((n) => (n % 2 === 0 ? "even" : "odd"), ["even"]);
// => { even: [], odd: [1, 3] }
```

## Errors

An error a callback or a source throws, or a `Promise` one of them gives rejects with, is what the resolver rejects with. Nothing more is read, and the source has closed by the time the error comes, as with `for await`. With a `concurrent` above 1 the callbacks that are still running end first too; an abort doesn't wait for them. An invalid argument throws at once, at the call it is given to: `Yielded.take(-1)` throws by itself.

## Writing an operator

An operator does its work in an async generator. The generator yields a message that says what it needs next:

| Message                   | Meaning                                                                                                                                  |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `{ type: "READ" }`        | read the next item; the `yield` gives it back                                                                                            |
| `{ type: "WRITE", data }` | give `data` to the next operator, and go on once it is taken from this one. With one item at a time, only when the next one is asked for |

An operator awaits what it needs awaited itself, as any async function does: an answer, as in `if (await predicate(item)) yield { type: "WRITE", data: item }`, and an item it writes, as in `yield { type: "WRITE", data: await mapper(item) }`. The next operator reads what was written, as it is: `ICreateOperator<TIn, TOut>` reads `TIn` and writes `TOut`, and nothing between them awaits a `Promise`.

Everything it gives, it yields. It is finished when it returns, and the source is closed then; a value it returns is ignored. Anything else it yields, or a bare `yield`, rejects the pipeline with a `TypeError`.

An operator is a function that returns `{ run }`, with the generator function. Around it is the function you call to make the operator, so there are three levels. Each level is there for something:

```ts
import { Yielded, type ICreateOperator } from "@jenbuska/yielded";

/** Gives every `step`th item. */
function every<T>(step: number): ICreateOperator<T> {
  // 1. When you write `every(2)`: check the arguments.
  if (!(step >= 1)) throw new RangeError(`every(step): got ${step}`);

  return () => {
    // 2. Once for each `Yielded(…)`: what the operator remembers.
    let index = 0;

    return {
      run: async function* () {
        // 3. The work.
        while (true) {
          const data = yield { type: "READ" };
          if (index++ % step === 0) yield { type: "WRITE", data };
        }
      },
    };
  };
}

const everyOther = every(2);
await Yielded(["a", "b", "c", "d", "e"], everyOther).toArray();
// => ["a", "c", "e"]
await Yielded(["f", "g", "h"], everyOther).toArray();
// => ["f", "h"]
```

- **The function you return** runs once for each `Yielded(…)`, so an operator you keep in a variable starts from the beginning every time. It runs when `Yielded(…)` is called, so what it throws is thrown there.
- **The generator** runs once in a pipeline, and `count` times side by side with `{ concurrent: count }`, except in `"one-per-step"`, where it runs once. They are all started when the pipeline is first read, before the first item is. Those copies share what the function declares, as they do for the library's own operators. So change what they share in one go, with no `yield` or `await` between reading and writing it: another copy can run during either.
- **When a copy returns, the operator is finished**, as it is with one item at a time: its copies get no more items once the pipeline has heard of it, and those that still have one go on. Hearing of it takes a moment, so in `"many-per-step"` and `"unordered"` another copy can be given one more item in between. An operator that must get nothing after it has returned returns `{ run, maxConcurrent: 1 }`, which gives it one copy whatever `concurrent` is, as `take` has. So count an item when it comes, not when you ask for it, as `take` does: a copy that returns then never leaves another one waiting for an item it needs.

When the source ends, the generator is returned at its `READ`, so a `finally` block is where it gives what it still holds:

```ts
const withTotal = () => {
  let total = 0;
  return {
    run: async function* () {
      try {
        while (true) {
          const data = yield { type: "READ" };
          total += data;
          yield { type: "WRITE", data };
        }
      } finally {
        yield { type: "WRITE", data: total };
      }
    },
  };
};

await Yielded([1, 2, 3], withTotal).toArray();
// => [1, 2, 3, 6]
```

That `finally` block runs when the operator's own code throws, too, for example a callback it calls. What it yields then goes on before the error, so clear what it holds in a `catch` if that shouldn't happen. When the source or another operator fails, or the pipeline is aborted, the generator is returned as well, and what it yields then is dropped: nothing is thrown at it.

## With an AI coding assistant

The package carries its own documentation: every operator, resolver and option has its JSDoc, with an example, in `dist/index.d.ts`, and this README is in the package too. An assistant that knows an earlier version writes the method chain, `Yielded.from(source).map(…)`, which is gone. A few lines in your project's instructions for it, such as `CLAUDE.md` or `AGENTS.md`, keep it right:

```md
## @jenbuska/yielded

- A pipeline is one call: `await Yielded(source, Yielded.map(f), Yielded.filter(g), { concurrent: 3 }).toArray()`. There is no `Yielded.from(…)` and no chain of operator methods.
- The operators are functions on `Yielded`. The resolvers (`toArray()`, `first()`, `reduce()` and the others) are methods of what `Yielded(…)` returns, and each gives a `Promise`.
- An operator's callback may be async. A resolver's callback may not.
- A pipeline is read once: a second resolver on the same pipeline rejects. Call `Yielded(…)` again for each read.
- Before using an operator, a resolver or an option, read its JSDoc in `node_modules/@jenbuska/yielded/dist/index.d.ts`, or `node_modules/@jenbuska/yielded/README.md`.
```

## Migrating from the method chain

Earlier versions chained methods on `Yielded.from(source)`. The operators and resolvers have the same names; what changed is where they go.

| Before                                  | Now                                                                 |
| --------------------------------------- | ------------------------------------------------------------------- |
| `Yielded.from(source).map(f).toArray()` | `await Yielded(source, Yielded.map(f)).toArray()`                   |
| `Yielded.from(source, { signal })`      | `Yielded(source, …operators, { signal })`                           |
| `.awaited().map(asyncFn)`               | `Yielded.map(asyncFn)`                                              |
| `.awaited().filter(asyncPredicate)`     | `Yielded.filter(asyncPredicate)`                                    |
| `.parallel(3).map(asyncFn)`             | `Yielded(source, Yielded.map(asyncFn), { concurrent: 3 })`          |
| a `Promise` passed on as an item        | it is awaited: no operator is given a `Promise`                     |
| a sync pipeline's result                | always a `Promise`: `await` it                                      |
| `for…of` over a sync pipeline           | `for await…of`                                                      |
| an async callback in an async resolver  | do the async work in an operator first; resolver callbacks are sync |

## Contributing

Contributions are welcome! Please read our [Contributing Guide](CONTRIBUTING.md) for details on our code of conduct and the process for submitting pull requests.

## License

MIT © [jEnbuska](https://github.com/jEnbuska)

## Related Resources

- [MDN: Iteration protocols](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Iteration_protocols)
- [MDN: Generator](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Generator)
