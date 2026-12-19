# Yielded playground

Build a pipeline by dragging functions into it, and see when each of its callbacks runs.

```bash
pnpm build
pnpm --filter playground-example dev
```

The first command builds the library, which the playground imports as an installed copy would. Run both from the repository root.

## What is in it

- **The code** in the middle is the pipeline, and it runs as written, with the real `Yielded`. Every change runs it again.
- **The functions** on the left are what an operator is given: mappers, predicates, `flatMap` mappers, pairwise mappers and `batch` predicates, sync and async. Drag one into the code, or click it to add it at the end. It gets the operator that fits it, which the line lets you change. What an async one returns is awaited before the next operator gets it.
- **`compose(…)`** is a block that other lines are dragged into. It is a name for them: the pipeline runs them as if they were written out.
- **A function of your own** is added at the bottom of the list, and stays in the browser's storage.
- **The timeline** at the bottom has a row for the source, for each operator with a function, and for what the pipeline gives. A bar is one call. A dashed box after it says that what it gave was ready, but the next operator took it only later.

Every item is a number, or stands for one: `num(item)` gives an array's sum and an object's `id`. So each function works with what any other gives.

With nothing async in the pipeline everything happens within a millisecond, so the timeline then shows the order things happened in instead.
