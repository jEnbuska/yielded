# `Yielded.from(source, options?)`

Starts a pipeline over `source`: a sync pipeline over a sync iterable or an iterator, an async one over an async iterable or a `Promise`.

```ts
Yielded.from([1, 2, 3])
  .map((n) => n * 2)
  .toArray();
// => [2, 4, 6]
```

## Base behaviour

- `source` is read item by item, as the pipeline runs. `Yielded.from` itself reads nothing: it only gets the source's iterator ([Laziness](../../docs/topics/flows.md#laziness)).
- The flow of the pipeline depends on the source ([The three flows](../../docs/topics/flows.md)):

  | `source`                                                                        | Flow  |
  | ------------------------------------------------------------------------------- | ----- |
  | A sync iterable: an array, a string, a `Set`, a `Map`, a generator, an iterator | Sync  |
  | A value that is both sync and async iterable                                    | Sync  |
  | A plain iterator: an object with a `next()` method, as `Iterator.from` takes it | Sync  |
  | An async iterable or an async generator                                         | Async |
  | A `Promise` of a sync iterable or of an async iterable                          | Async |

- `options.signal` is an `AbortSignal` for the whole pipeline, with any source ([Abort signals](../../docs/topics/abort-signals.md)). In a pipeline that stays sync, the source reads nothing after the abort, and the resolver throws the signal's `reason` once it's done ([A pipeline that stays sync](../../docs/topics/abort-signals.md#a-pipeline-that-stays-sync)).

## In each flow

### Sync

Any object with a `[Symbol.iterator]()` method gives a sync pipeline, and its resolvers return the value itself:

```ts
Yielded.from("abc").toArray();
// => ["a", "b", "c"]

Yielded.from(new Set([1, 2, 2, 3])).toArray();
// => [1, 2, 3]

Yielded.from(new Map([["a", 1]])).toArray();
// => [["a", 1]]

function* naturals() {
  let n = 1;
  while (true) yield n++;
}

Yielded.from(naturals()).take(3).toArray();
// => [1, 2, 3]
```

**A value that is async iterable too gives a sync pipeline.** It has both a `[Symbol.iterator]()` and a `[Symbol.asyncIterator]()` method, and `Yielded.from` reads it through `[Symbol.iterator]()`, as its type says:

```ts
const both = {
  *[Symbol.iterator]() {
    yield "sync";
  },
  async *[Symbol.asyncIterator]() {
    yield "async";
  },
};

Yielded.from(both).toArray();
// => ["sync"]
```

To read its async iterator instead, pass an object that has only that one:

```ts
await Yielded.from({
  [Symbol.asyncIterator]: () => both[Symbol.asyncIterator](),
}).toArray();
// => ["async"]
```

A plain iterator, an object with a `next()` method but no `[Symbol.iterator]()`, gives a sync pipeline too, read as `Iterator.from` reads it. Its `return()`, if it has one, closes it when the pipeline stops early:

```ts
let n = 0;
const counter = { next: () => ({ value: n++, done: n > 3 }) };

Yielded.from(counter).toArray();
// => [0, 1, 2]
```

A plain iterator is always read in the sync flow: one whose `next()` returns a `Promise` isn't awaited. As with `Iterator.from`, the `Promise` is read as a result that isn't done and has no `value`, so the pipeline yields `undefined` and never ends. Give an async iterator a `[Symbol.asyncIterator]()` method instead.

The items aren't awaited: an array of `Promise`s gives the `Promise`s. Call `awaited()` or `parallel(count)` to await them:

```ts
await Yielded.from([Promise.resolve(1), 2])
  .awaited()
  .toArray();
// => [1, 2]
```

### Async

An async iterable or an async generator without a `[Symbol.iterator]()` method gives an async pipeline, and its resolvers return a `Promise`:

```ts
async function* pages() {
  yield "page 1";
  yield "page 2";
}

await Yielded.from(pages()).toArray();
// => ["page 1", "page 2"]
```

**A `Promise` gives an async pipeline too.** The pipeline awaits it when it runs, then reads the iterable or the iterator it resolves to, sync or async:

```ts
await Yielded.from(Promise.resolve([1, 2, 3])).toArray();
// => [1, 2, 3]
```

An async source can take the pipeline's signal: `Yielded.from(source, { signal })` ([Where a signal goes](../../docs/topics/abort-signals.md#where-a-signal-goes)).

```ts
const controller = new AbortController();

const done = Yielded.from(pages(), { signal: controller.signal })
  .map((page) => page.toUpperCase())
  .toArray();
```

### Parallel

`Yielded.from` never gives a parallel pipeline: call [`parallel(count)`](../operators/parallel/README.md) on what it returns, over a sync or an async source.

```ts
await Yielded.from(pages())
  .parallel(2)
  .map(async (page) => page.length)
  .toArray();
// => [6, 6]
```

## Stopping and closing

When the pipeline stops before the source runs out, with `take`, `first`, an error or an abort, the source's iterator is closed with its `return()`, so a generator's `finally` blocks run ([Stopping early](../../docs/topics/stopping-early.md)). A source that was never read isn't started, so a generator's `finally` doesn't run then, as for any generator closed before its first `next()`.

A sync pipeline is built on `Iterator.from(source)`, and until its first step it has that iterator's methods:

- Over an array, a `Set`, a `Map` or a string, whose iterators have no `return()`, it has none either, and a stop leaves what it didn't read for the next read:

  ```ts
  const numbers = Yielded.from([1, 2, 3]);
  numbers.return;
  // => undefined
  numbers.find((n) => n === 1);
  // => 1
  numbers.toArray();
  // => [2, 3]
  ```

- Over a generator, it has the generator's `return()` and `throw()`, so a generator that catches the error goes on:

  ```ts
  function* retrying() {
    while (true) {
      try {
        yield "ok";
      } catch (error) {
        yield `caught ${error}`;
      }
    }
  }
  const pipeline = Yielded.from(retrying());
  pipeline.next();
  // => { value: "ok", done: false }
  pipeline.throw("x");
  // => { value: "caught x", done: false }
  ```

- After a step, it has a native helper's: `next()` and `return()`, and no `throw()`.

## Errors

- A source that throws, or a `Promise` that rejects, rejects the resolver, or throws from it in the sync flow ([Errors](../../docs/topics/errors.md)):

  ```ts
  await Yielded.from(Promise.reject(new Error("no data")))
    .toArray()
    .catch((error) => error.message);
  // => "no data"
  ```

- A `source` that isn't an object or a string, such as `5`, `null` or `undefined`, throws a `TypeError` when `Yielded.from` is called, naming `Yielded.from` and the value:

  ```ts
  Yielded.from(5);
  // => TypeError: Yielded.from(source): source must be an iterable, an async iterable, an iterator or a Promise of one, but got 5
  ```

- Any other object is taken as an iterator, as `Iterator.from` takes it, and read when the pipeline runs. One that isn't, such as `{ a: 1 }` or an object whose `next` isn't a function, throws a `TypeError` at its first read:

  ```ts
  const pipeline = Yielded.from({ a: 1 });
  pipeline.toArray();
  // => TypeError: undefined is not a function
  ```

- A `source` whose `[Symbol.iterator]()` or `[Symbol.asyncIterator]()` returns something that isn't an object, such as `5` or `null`, throws a `TypeError` when `Yielded.from` is called too, as `Iterator.from` does, naming the method and what it returned. `Yielded.from` calls the method once:

  ```ts
  Yielded.from({ [Symbol.iterator]: () => 5 });
  // => TypeError: Yielded.from(source): source[Symbol.iterator]() must return an object, but got 5
  ```

- A `Promise` that resolves to anything else, such as `Promise.resolve(5)`, rejects the resolver with that `TypeError` once the pipeline awaits it.
- An `options.signal` that isn't an `AbortSignal` or `undefined`, such as `{}`, `5` or `null`, throws a `TypeError` when `Yielded.from` is called, with any source, naming `Yielded.from`, `signal` and the value:

  ```ts
  Yielded.from([1, 2, 3], { signal: {} });
  // => TypeError: Yielded.from(source, { signal }): signal must be an AbortSignal or undefined, but got [object Object]
  ```

## Edge cases

- An empty source gives an empty pipeline: `Yielded.from([]).toArray()` is `[]`.
- An endless source is fine, as long as something stops the pipeline: `take`, [`takeWhile`](../operators/takeWhile/README.md), `find` and the like.
- A source is read once. To read the same array again, call `Yielded.from` again; a generator object can only be read once anyway.
- `{ signal: undefined }`, or an empty options object, gives no signal, with any source.
- A string is iterated by its characters, as `for...of` does.

## See also

- Topics: [The three flows](../../docs/topics/flows.md), [Abort signals](../../docs/topics/abort-signals.md), [Errors](../../docs/topics/errors.md), [Stopping early](../../docs/topics/stopping-early.md).
- Operators: [`awaited`](../operators/awaited/README.md) and [`parallel`](../operators/parallel/README.md), to switch flows.
