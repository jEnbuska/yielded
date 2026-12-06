# Yielded docs

The reference for `@jenbuska/yielded`: what every operator and resolver does in each flow, what it buffers and reads ahead, how it stops, what it throws, and its edge cases. The [README](../README.md) gives the overview, and each method's JSDoc gives its base case and links to its page here.

On the `main` branch, which the JSDoc and the README link to, these pages describe the latest release. On `dev`, they describe what the next release will do.

## Topics

Rules that many operators and resolvers share. Their pages link here instead of repeating them.

- [Order and concurrency in the parallel flow](topics/parallel-order.md): shared slots, completion order and reading ahead.
- [Stopping early](topics/stopping-early.md): closing the source, and errors after the stop being ignored.
- [The three flows](topics/flows.md): sync, async and parallel, laziness, switching between them, and the methods that aren't in every flow.
- [Abort signals](topics/abort-signals.md): where a pipeline takes its signal, what aborting does, and the errors a signal throws.
- [Errors](topics/errors.md): how an error reaches the caller in each flow, closes the source, and what happens when several callbacks throw.

## Operators

Steps that yield to the next one. Methods without a link have no page yet; their JSDoc is the reference until they do.

Creating a pipeline and switching flows:

- [`Yielded.from`](../src/from/README.md)
- [`awaited`](../src/operators/awaited/README.md)
- [`parallel`](../src/operators/parallel/README.md)

Slicing:

- `take`
- `drop`
- `dropLast`
- [`takeWhile`](../src/operators/takeWhile/README.md)

Transforming:

- `map`
- `filter`
- `flat`
- `flatMap`
- `tap`
- `mapPairwise`

Batching:

- `batch`

## Resolvers

Terminal steps that consume the pipeline and return a value: the value itself in the sync flow, a `Promise` of it in the async and parallel flows.

Collecting:

- `toArray`
- `toSet`
- `toSorted`
- `toReversed`
- [`toLast`](../src/resolvers/toLast/README.md)
- `groupBy`

Reducing:

- `reduce`
- `count`
- `sumBy`
- `minBy`
- `maxBy`

Finding and consuming:

- `first`
- `last`
- `find`
- `some`
- `every`
- `consume`
- `forEach`
