# The runners

Rules for `src/runners/`, on top of [`src/CLAUDE.md`](../CLAUDE.md), which says how a pipeline runs as a whole. The maintainer decided these, and a change that goes against one needs their OK. The decisions named by number are in [`docs/concurrency-decisions.md`](../../docs/concurrency-decisions.md). Paths are from `src/`.

## The files

- `runOneAtATime.ts`: a count of 1, whatever the order.
- `runOnePerStep.ts`, `runManyPerStep.ts`, `runUnordered.ts`: one for each order, with a count above 1.
- `runnerUtils.ts`: what more than one runner asks of the jobs and does to them, and what a runner answers, `RunnerOutcome`: `findJob`, `findMove`, `moveItem`, `giveToReader`, `isSourceWanted` and `tellTopTheEnd`.

`runners/` reads and calls the jobs of `pipeline/PipelineJob.ts`, and knows nothing else of `pipeline/`.

## What a runner is

- **A runner** (`runOneAtATime`, `runOnePerStep`, `runUnordered`, `runManyPerStep`) is a plain function, `(jobs) => RunnerOutcome`, with no loop and no `await` (the maintainer, 2026-12-23: "Maybe they the runners dont need to be generator functions instead they could be just functions", "Every loop we call them again"). Each call does the first of these that it can, the furthest down first: it gives the reader an item the last operator holds, moves an item to an operator that waits for one (`findMove` and `moveItem` in `runners/runnerUtils.ts`), reads the source, and tells the top step's copies that wait for an item the end once nothing is above them. It takes out no job and handles no error: both are the pipeline's (the maintainer: "No error case handling in runners but that logic is purely catched in createPipelineGenerator"). The built-in operators call a callback only with an item they just read.
- **The job furthest down goes on first** (the maintainer's decision): `jobs` has the last operator first, and a runner does the first thing it finds.
- **An item is begun only when it's needed.** A runner waits for the last operator's answer after it gave the reader an item, and the source is read only when a copy of the first operator waits for an item, so with one item at a time nothing is read ahead, by the source or by an operator (`runOneAtATime`). With more, the pipeline works ahead by up to `concurrent` items.

## The orders

- **The orders differ in how many copies an operator has and in which item may go on**, and in nothing else:
  - `"one-per-step"`: one copy of each operator (`runOnePerStep`);
  - `"unordered"`: `concurrent` copies, or as many as the operator says itself, and the item of any of them goes on (`runUnordered`);
  - `"many-per-step"`: the same copies, and only a step's oldest item goes on (`runManyPerStep`).
- **`concurrent` is a count, or `[count, order]`**: an order can't be given without a count (the maintainer's decision), because all but one do nothing with one item at a time. A count alone has the order `"many-per-step"` (the maintainer's decision), so that `concurrent` alone changes how soon the items come, not which or in what order.
- **A count of 1 is one item at a time, whatever the order** (`asCountAndOrder`; the maintainer's decision of 2026-12-23, decision 33 in `docs/concurrency-decisions.md`, which replaced the `RangeError` for `[1, "unordered"]`): with one item at a time every order gives the same. It has a runner of its own, `runners/runOneAtATime.ts`, where nothing goes on before it is asked, as with `Iterator.from(…)` and its helpers: the reader asks the last operator, one that wants an item has the step above it asked, up to the source, and each call is waited for. So `flatMap` reads its inner iterator only as far as the step after it asks. With a count above 1 an operator goes on as soon as its item is taken, which is what lets the runners work side by side, so there it reads one ahead.
- **With every order but `"unordered"` the items are the same as with one item at a time**, in the same order. An error is not always the same: with a `concurrent` above 1 the pipeline works ahead, so a callback can fail for an item that one item at a time never reaches, and the items that are still in work when it fails are not given (decision 34). Measured on 2026-12-24: over `[1, 2, 3, 4]`, with a `map` whose item 3 fails after 5 ms while the others take 20 ms, and a `take(2)`, one item at a time and `"one-per-step"` give `[1, 2]`, and `"many-per-step"` and `"unordered"` reject. `tests/stress/random-orders.test.ts` checks on random pipelines that an order where nothing overtakes gives what one item at a time gives, or a start of it before an error, with composed operators anywhere in them and inside each other, and that every mix of orders gives the same items: run it after any change to the runners or to how the jobs are started.

## Changing a runner

- A runner has no loop, no `await`, no count and no error handling, and takes no job out of the matrix: those are the pipeline's (`pipeline/CLAUDE.md`).
- What two runners do the same way is one function in `runnerUtils.ts`.
- A behaviour of an order is tested in `tests/orders.test.ts`, and one that every order shares in `tests/runner.test.ts`, for each of the four settings. Then run `pnpm test:perf`.
- A change that makes an order slower is measured and said: the maintainer weighed a 13 to 16% cost against a rule in decision 41, and chose the speed.
