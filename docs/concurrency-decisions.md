# Concurrency decisions

How a pipeline runs with `concurrent`, decision by decision, each with its code and a timeline. The number of calls an operator or a pipeline makes at once is called its `concurrent` here, as the option is; the titles of some tests call it a count. It is a working document of [#421](https://github.com/jEnbuska/yielded/issues/421), the runner rewrite on `beta`: it records what the maintainer decided and what is still open, and it changes as the design does. A new decision is added here with its date, its code and its timeline, and anything it contradicts is said beside it.

## How to read a timeline

- A box is one call of a callback, with the item's number in it. A dashed box is an item that is ready and waits for the next operator.
- A timeline is either **measured** or **simulated**, and its title says which.
  - Measured: the code of `src/`, run on a clock that moves only when every callback waits, so the times are exact. Calls that end at the same moment end one after another, each in a turn of its own, as with real timers. The [playground](../examples/playground) gives the same timelines.
  - Simulated: the rules written beside it, applied by a script. Nothing in `src/` does it.
- The letters are runners. `A`, `B` and `C` are the pipeline's, and `a` to `d` those a composed operator had before decision 14. A row is a runner, so a box on row `B` is a call that runner `B` made.
- The `idle` rows of a simulated timeline show each of the pipeline's runners when it makes no call: it stays with the composed operator, or it is free and has nothing to do.
- Numbered rows are in measured timelines of an ordered pipeline with `concurrent` above 1. It has no runners today (see [the traces](#the-traces-runners-in-an-ordered-pipeline)): each operator has a copy for each item it holds, and a row is a copy.
- The callbacks take 20 ms for `check` and `save` and 60 ms for `fetch`, unless a section says otherwise.

## Decided

### 1. `concurrent`: a number and an order

```ts
Yielded(source, ...operators); // one item at a time
Yielded(source, ...operators, { concurrent: 3 }); // "many-per-step"
Yielded(source, ...operators, { concurrent: [3, "one-per-step"] });
Yielded(source, ...operators, { concurrent: [3, "unordered"] });
Yielded.compose(...operators, { concurrent: 2 }); // an operator with its own concurrent
```

- `"many-per-step"` and `"one-per-step"` give the items in the source's order. `"unordered"` gives each as it is ready.
- `concurrent: 1` is `"one-per-step"`. `[1, "unordered"]` and `[1, "many-per-step"]` throw a `RangeError`: "Throw for both". Decision 33 replaces the `RangeError`: a count of 1 is one item at a time, whatever the order.
- `compose` replaced `Yielded.concurrent`, and takes other composed operators.

### 2. `batch` and `takeWhile` run only with one item per step

```ts
// Throws a TypeError.
Yielded(source, Yielded.takeWhile(isSmall), { concurrent: [3, "unordered"] });
```

> If we accept order as arg we should throw if batch or takeWhile are ran in a mode that is not supported

Whether they can do more is set aside: "let's look at the last after everything else is stable".

### 3. `mapPairwise` in `"unordered"` pairs whatever comes next

Several runners share what it remembers, so an item can be skipped or paired twice. "I think thats fine for unordered".

### 4. The pipeline's own operators share the pipeline's `concurrent`

```ts
// Up to 5 calls of `a` and `c` together, not 5 of each.
Yielded(source, a, Yielded.compose(b), c, { concurrent: 5 });
```

> That is not correct. It should be 5.

**Since decision 14** `b` is counted with them: up to 5 calls of `a`, `b` and `c` together.

Decided 2026-12-18, after a version that gave the operators before a composed one and those after it 5 calls each. Test: "the pipeline's own operators before and after it share the pipeline's count".

### 5. A composed operator in another multiplies only in `"unordered"`

```ts
const fetchTwo = Yielded.compose(Yielded.map(fetchUser), {
  concurrent: 2,
});

Yielded(ids, fetchTwo, { concurrent: [3, "unordered"] }); // up to 6 fetchUser calls
Yielded(ids, fetchTwo, { concurrent: 3 }); // up to 2
```

> 2 fetchUser calls at once is the righty answer

**Undone by decision 14:** a composed operator has no count, so this code throws a `TypeError`.

**Changed by decision 12:** in `"unordered"` each runner has its own copy of the composed operator, and one runner runs that copy, so `fetchTwo` there throws a `TypeError` now. The ordered line holds.

Decided 2026-12-18. In `"unordered"` each of the 3 runners has its own copy of the composed operator. In the ordered orders there is one, which every item goes through. Test: "its count is for each runner of an unordered one around it, so the counts multiply".

### 6. A runner awaits one answer at a time

```ts
Yielded(
  ids,
  Yielded.filter(checkIsExistingUserId),
  Yielded.compose(Yielded.map(fetchUser), { concurrent: 2 }),
  Yielded.map(enrichUserDetails),
);
```

> I expect we are never resolving filter and map at the same time
>
> I expect that when ever receive user from compose we don't initiated filtering next but map
>
> If we are mapping and we receive user we will do the mapping of the next user
>
> If there is already to 2 fetchUsers ongoing we do not process mapping nor filtering since composed is then considered 1 work

> If filter would yield RESOLVE we wait for it until processing something else. If filter yields WRITE we jump to map

**Undone by decision 14:** a composed operator has no count or runner of its own. The pipeline's one runner makes every call, one at a time.

**Undone by decision 12:** the code above throws a `TypeError` now, since its one runner stays with the composed operator while that has an item, and could never give it a second. With `{ concurrent: 2 }` for the pipeline it runs by the rules of decision 11.

Decided 2026-12-18. The pipeline has one runner, `A`. An answer it waits for inside the composed operator stops that operator's own runner, not `A`, so `A` filters item 2 while user 1 is fetched. Test: "with one item at a time, the pipeline's own operators await one answer at a time".

![One runner filters and enriches one at a time while up to 2 users are fetched](concurrency/one-at-a-time.svg)

**Seen in the playground on 2026-12-18, and fixed by decision 9:** when the filter's answer came while a user was ready, the runner enriched that user first, because the work furthest down goes first, and the item that passed the filter was given to the composed operator only after it. With an `enrich` of 15 ms, item 3 had passed the filter at 115 ms and was fetched from 130. Now it is fetched from 115. Test: "an item that passed the filter is fetched at once, before a user that is ready is saved".

### 7. An ordered pipeline gives what one item at a time gives

With every order but `"unordered"` the result is the same as with one item at a time: the items, their order, and where an error comes. `tests/stress/random-orders.test.ts` checks it on random pipelines.

### 8. No operator is given a `Promise`

Decided 2026-12-18:

> All the values from from WRITE area awaited without "RESOLVE" before they are passed to READ. I think we can remove Yielded.resolve and instead do "RESOLVE" from where ever we might maybe we expecting a promise that needs to be handled

```ts
await Yielded(
  ids,
  Yielded.filter(checkIsExistingUserId), // its answer is awaited
  Yielded.map(fetchUser), // the user it resolves to is what `tap` gets
  Yielded.tap(save), // awaited before the user goes on
).toArray();
```

- **Changed by decision 13:** `RESOLVE` is gone too. There are two messages, `READ` and `WRITE`, and an operator awaits an answer it needs itself.
- The runner awaits a `Promise` an operator writes before the next operator reads it. `Yielded.resolve(operator)` is gone, and so is the `TAP` message: there are three messages, `READ`, `WRITE` and `RESOLVE`.
- An operator yields what its callback answers in a `RESOLVE`: `filter` and `tap`, and `flatMap` for what its mapper returns. A value that isn't a `Promise` comes straight back, so a pipeline of sync callbacks takes no more turns than before. `takeWhile` and `batch` don't (decision 10).
- A `Promise` among the source's items is awaited too. The first plan was to leave it as it is, but then an operator that passes its items on, such as `take`, would write a `Promise` that the runner awaits, and the item's type would be wrong.
- A resolver's callback is still not awaited (`find`, `some`, `every`, `reduce`, `forEach` and the others), and its type refuses a `Promise` (decision 10).
- **It contradicts nothing above.** Decision 6 holds as it is: a runner awaits one answer at a time, and a `Promise` it writes is such an answer.

### 9. An operator goes on with its answer before anything else

Decided 2026-12-18:

> If a operator does RESOLVE after that we never stop between to check if there is more important work to be done (this might cause some differences between what runner we expect to run spesific work from previous etc. but forexample RESOLVE, WRITE should be considered like dynamic or RESOLVE, READ etc.)

> Ofcourse I guess there is the case of the operator being {done: true ... }, in that case I guess we need to check then if there is work still downstream...

- **Since decision 13 this holds by itself:** the callback's answer and what the operator does with it are in one call of its generator, which a runner awaits. Nothing in the runner serves an answer first any more.
- When the answer an operator awaited comes, the operator goes on at once, and what it then writes is given to the next operator, before any other work is looked for. `RESOLVE` and what follows it are one step.
- If it reads again or returns instead, nothing is handed on, and the work furthest down goes first as before.
- In an ordered pipeline with several items only the first item in an operator hands on, so an answer for a later item still waits for the ones ahead of it.
- A composed operator that holds an item to give takes one that comes all the same: giving it an item is nobody's work (rule 4 of decision 11).
- **It changes decision 6 in one place**, the playground finding there. Decision 6's own words say the same: "If filter yields WRITE we jump to map".

### 10. `takeWhile` and `batch` answer at once, and a resolver refuses a `Promise`

Decided 2026-12-18:

> None of the final result function should accept Promises returned from callback
>
> batch return value needs to be boolean (in typing) and it's not awaited
>
> takeWhile return value needs to be boolean (in typing) and it's not awaited

```ts
Yielded.takeWhile(async (n: number) => n < 3); // a type error
await Yielded([1, 2]).some(async (n) => n > 1); // a type error
```

- The predicates of `takeWhile` and `batch` are typed `=> boolean`. A `Promise` given all the same is truthy: it isn't awaited.
- A callback of `find`, `some`, `every`, `forEach` and `reduce` that returns a `Promise` is a type error, and so is a `Promise` as `reduce`'s initial value. The selectors of `sumBy`, `minBy`, `maxBy`, `groupBy` and the others were typed to return a number or a key already. It is types only: nothing checks it when the pipeline runs.
- `filter`, `tap`, `map`, `mapPairwise` and `flatMap` take a `Promise` as before (decision 8).

### 11. An ordered pipeline is built from runners

**Changed by decision 14:** the line is still built from runners, by rules 1, 2 and 6. Rules 3 to 5, and everything below about a composed operator's count, are undone.

Decided 2026-12-18, of the traces below and question 4: "Yes you should rebuild it". `src/runner/line.ts` (then `src/crews/line.ts`) follows rules 1 to 6 of "The rules that give the traces", with **6a**: a `check` starts while the composed operator is full, and none while an item waits for room.

- Tests, on the real `Yielded` with a clock: `tests/traces.test.ts` has the traces for `concurrent: 3` and `concurrent: 4` call by call, and `concurrent: 2` by 6a. `tests/stress/random-orders.test.ts` counts the calls made at once in 2000 random pipelines: never more than `concurrent`, nor a composed operator more than its own. The line before the rebuild failed all of these.
- **One runner kept decision 6**, not rule 5, until decision 12: with `concurrent: 1` the runner made its own calls while the composed operator held an item. Now it stays, as rule 5 says.
- **Calls that end at the same moment.** The traces have them all over before anything is decided. Real timers end them one after another, and the pipeline goes on with the first before it knows of the second. In the trace for `concurrent: 3` the checks of items 4 and 5 end at 40 ms: when item 4 is in, item 5 isn't waiting for room yet and two runners are idle, so item 6 is checked at 40 ms, where the trace has it at 120, and the six items take 160 ms where the trace takes 220. Both are in the tests. The rules are the same; rule 6 depends on which of two calls ends first.
- **What a composed operator holds** is counted as the items given to it less the items taken out, and nothing once all in it is idle. One that drops or adds items inside is then counted too high or too low for a while: a runner may stay, or not stay, where the rule says otherwise. The calls never exceed `concurrent`.
- Who makes a call can't be seen from outside, so no test names a runner.

### 12. One runner runs by the same rules, and a composed operator's count needs two

**Changed by decision 14:** one runner is still a line of one. A composed operator has no count to throw for, no runner of its own for the pipeline's to stay with, and the lone runner's exception is gone with them.

Decided 2026-12-18:

> Thats not right. Single runner should stay and wait until composed resolves.

> We might want to warn or throw if the callee of composed is not able to leverage the concurrency of composed

> To my understanding that is extra logic isint it if the single works differently?

```ts
// One runner: it stays with the composed operator while that has an item.
Yielded(
  ids,
  Yielded.filter(check),
  Yielded.compose(Yielded.map(fetch)),
  Yielded.map(save),
);

// Throws a TypeError when it is called: one runner could never give it a second item.
Yielded(ids, Yielded.compose(Yielded.map(fetch), { concurrent: 2 }));
```

Measured, one runner `A` and the composed operator's runner `a`, with `check` and `save` of 20 ms and a `fetch` of 60 (`tests/traces.test.ts`):

```text
0 ms    Check 1 | A
20 ms   Fetch 1 | a      A stays
80 ms   Save 1  | A
100 ms  Check 2 | A
120 ms  Fetch 2 | a      A stays
180 ms  Save 2  | A
200 ms  Check 3 | A
220 ms  Fetch 3 | a      A stays
280 ms  Save 3  | A
300 ms  done
```

- One runner is a line of one, by rules 1 to 6 (`src/runner/line.ts`). The crew that was only for it is gone.
- `Yielded.compose(…, { concurrent })` with a count above 1 throws a `TypeError` where one runner runs it: in a pipeline without `concurrent`, in a composed operator without it, and in an `"unordered"` one, where each runner has its own copy. An operator gets `concurrent` in its options for this.
- `flat` and `flatMap` run anywhere, one runner included. A throw for them there was built and removed the same day: "parallel 1 should be able to handle operators with flat and flatMap".
- **One exception to rule 5, for a runner that is alone.** A composed operator can hold an item that no call brought it: the last group of a `batch` at the end of the source, and every item of a `flatMap` after the first. If the item ahead of it still needs a call after the composed operator, only the runner that stays could make it, and the pipeline never ended: 1,510 of 57,660 combinations of `map`, `flatMap` and `batch` hung. So a lone runner makes the calls after a composed operator that holds an item, and still reads nothing and calls nothing before it. For every count this broke four of the traces, so it is for one runner only. `tests/stress/random-orders.test.ts` runs the 57,660 combinations with one runner and with two.
- **It contradicts decision 6**, which had the one runner filter item 2 while user 1 was fetched, and decision 5's `"unordered"` line. Both are marked above.

### 13. An operator is an async generator, and awaits what it needs itself

Decided 2026-12-19:

> The idea I had was to make the operators return a async generator function's instead of generator functions so they can do the awaiting them selfs
>
> We would have an array of results, handled etc passed to each runner's so they always take work from the array form the bottom first

> I think we will not need to have RESOLVE type action anymore if we can do some promise race stuff and keep track of who is watching witch work

> I think we need to change ICreateOperator typing it should return TOut
>
> The next TIn should be Awaited<TOut>

> Maybe it's easier to do the changes here: `IRunOperator<Awaited<TIn>, TOut>`

```ts
function filter<T>(predicate: (item: T) => unknown): ICreateOperator<T> {
  return () =>
    async function* () {
      while (true) {
        const data = yield { type: "READ" };
        if (await predicate(data)) yield { type: "WRITE", data };
      }
    };
}

// What an operator writes may be a Promise. The next one reads it awaited.
const load: ICreateOperator<number, Promise<User>> = Yielded.map(fetchUser);
Yielded(
  ids,
  load,
  Yielded.tap((user) => save(user)),
); // `user` is a User
```

- There are two messages, `READ` and `WRITE`. An operator awaits an answer it needs (`filter`, `tap`, and `flatMap` for what its mapper returns), and writes anything else as it is: the runner awaits a `Promise` that is written before the next operator reads it, as in decision 8.
- A line's runners are real: each is a loop that looks for the call furthest down that it can make, makes it and awaits its answer (the maintainer, 2026-12-19: "I think the runners them selfs could probably manage their works them selfs", over shared arrays that "aways assign and check based on indexes"). What they share is the line's `stations`, by the operators' indexes: each operator's generators that want an item, and the items in it with the results that wait. There is no object for a copy of an operator any more. Which runner makes a call can't be seen from outside, so the tests are unchanged.
- Each crew goes on by itself. Nothing hands turns down from the pipeline, and a composed operator is no generator: the line it is in keeps its crew. **Since 2026-12-19** there is no crew: one loop runs the pipeline's lines (`src/runner/pipeline.ts`), and a composed operator is its operators written out (decision 14).
- **The traces of decision 11 and the one of decision 12 hold call by call**: `tests/traces.test.ts` passes unchanged, with calls ending together and in turns. So do the random pipelines and the 57,660 combinations.

The maintainer was told the costs first, and decided to go on. What is different now:

- **The work furthest down goes first only within a crew.** Calls that answer at the same moment in a pipeline and in a composed operator in it go on in the order their `Promise`s settle: a decision of 2026-12-17 had the one further down first everywhere. The four tests of that across a composed operator are replaced by one within a pipeline (`tests/furthest.test.ts`).
- **A callback that answers at once can't be told from one that waits.** An operator in `"many-per-step"` gets a copy for an item that comes while its other copy is in a call, however short, and an `"unordered"` crew starts another runner then. Before, sync callbacks went through one copy. The items and their order are the same.
- **A generator can't throw when `Yielded(…)` is called.** What an operator of the caller's own throws before its first `yield` rejects the first read. The library's operators check their arguments and their order in the functions around the generator, which throw as before.
- **An operator in the middle of a callback is closed only once that has answered.** The pipeline itself still rejects at once on an abort, and stops at once when it has enough.
- **It is slower where nothing is awaited**: each step of an operator is a `Promise`. A million items through `map`, `filter`, `map` with sync callbacks took 3.85 s before and take 4.6 s now on Node 24, a fifth more. Most of that time was the line keeping track of its copies and runners already, not the generators.

### 14. A composed operator is its operators written out, and takes no options

Decided 2026-12-19:

> Could we assume that compose does not need a concurrency number at all but it would be always something the Yielded handles?

> Sure. Would we still have the "order" for compose?

No: an order is only given with a count, as `[count, order]`, so a composed operator has neither.

```ts
const fetched = Yielded.compose(Yielded.map(fetch)); // 60 ms

// These two are the same pipeline.
Yielded(ids, Yielded.filter(check), fetched, Yielded.map(save), {
  concurrent: 3,
});
Yielded(ids, Yielded.filter(check), Yielded.map(fetch), Yielded.map(save), {
  concurrent: 3,
});

// Throws a TypeError where it is written: `concurrent` is the pipeline's.
Yielded.compose(Yielded.map(fetch), { concurrent: 2 });
```

Measured, 6 items, `check` and `save` of 20 ms and a `fetch` of 60 (`tests/traces.test.ts`). Each runner makes one call at a time. Which runner makes which call can't be seen from outside: this is one way to read it.

| ms  | Runner A | Runner B | Runner C |
| --- | -------- | -------- | -------- |
| 0   | check 1  | check 2  | check 3  |
| 20  | fetch 1  | fetch 2  | fetch 3  |
| 80  | save 1   | save 2   | save 3   |
| 100 | check 4  | check 5  | check 6  |
| 120 | fetch 4  | fetch 5  | fetch 6  |
| 180 | save 4   | save 5   | save 6   |
| 200 | done     |          |          |

With one runner, 3 items: `check`, `fetch` and `save` of item 1 from 0, 20 and 80 ms, item 2 from 100, item 3 from 200, done at 300 ms.

- `Yielded` puts a composed operator's operators in its place before anything is created (`unpack` in `src/operators/compose.ts`, called by `splitYieldedArgs`), however deep it is. The runners never see one.
- So there is one count, the pipeline's: its calls at once, the items it holds, and how far it reads ahead. That answers "What `concurrent` limits" below: there is nothing left to choose between.
- Decision 7 holds everywhere: an operator in a composed one gets its items as it would written out.
- Tests: `tests/traces.test.ts` has the times above, and that a composed operator changes none of them, with `concurrent` 1 to 4. `tests/stress/random-orders.test.ts` builds its random pipelines with composed operators anywhere and inside each other, and compares them with the same operators written out.

- **A callback that still runs counts until it answers**, also when nobody waits for it any more: after a `take` has enough, the callbacks before it that are still running keep their runners until they answer. Found by the stress test on 2026-12-19 with `concurrent: 3`, a slow `map`, `take(1)`, `flatMap` and another `map`: 5 callbacks ran at once, the 2 that were dropped and 3 new ones. Now 3 do (`tests/compose.test.ts`, "counts a callback that still runs after an operator has enough"). The cost: what comes after such a `take` waits for those callbacks.

**What it undoes**, each marked where it is:

- **Decision 5**: a count of its own for a composed operator, and counts that multiply in `"unordered"`.
- **Decision 6**: the pipeline's runner going on while a composed operator's runner waits.
- **Decision 11**, rules 3 to 5: a composed operator as one work with its own budget. Its traces had up to 4 fetches at once with `concurrent: 3`, which can't be written any more: with `concurrent: 3` there are 3.
- **Decision 12**: the `TypeError` for a count above 1 where one runner runs it, and the lone runner's exception.

**What can't be said any more:**

- A limit for one part of a pipeline: 2 fetches at once in a pipeline of 5.
- More calls in one part than the pipeline's own: 4 fetches with 2 for the rest.
- An order for one part: an `"unordered"` section, or one item at a time for a `batch` or `takeWhile` among several items at once. Those two now need `"one-per-step"` for the whole pipeline (decision 2).

**Built first, and replaced by this the same day:** a composed operator as an async generator of its own, as every operator is ("make the compose look like an other operator from the outside point of view"). The line had `concurrent` generators of it, each with its own generators of the operators inside. It worked, with four changes in behaviour: the pipeline's `concurrent` capped a composed operator's count, one in another couldn't have a count, an operator that remembers something saw the items in arrival order inside one with a count (against decision 7), and less was read ahead. Three of the four came from the count, so the count went instead. The commit is `7c7afff`.

### 15. A Promise of a source is awaited by every call

**Undone by decision 16:** a Promise is no source any more, so nothing below can be written. `Yielded(ids)` throws a `TypeError`.

Decided by the maintainer on 2026-12-20: "Accept them", of the three changes below. They came with the code the maintainer asked for the day before: "`next: async () => inTurn(await pipeline, async () => next(await pipeline))`", in place of a source object that hid the Promise behind its own `next` and `return`.

The pipeline's data is a Promise, and `next()` and `return()` both await it. For a Promise of a source, nothing is opened, started or read before the source is there.

Since the maintainer's change of the same day every source goes that way, a plain one too: it is opened on the next microtask, not when `Yielded` is called. What is no source still throws a `TypeError` when `Yielded` is called (`assertIsSource`).

```ts
// src/runner/pipeline.ts, in createPipeline
const pipeline = untilAborted(source, signal).then(start);

return Object.assign(Object.create(pipelineMethods), {
  next: async () => inTurn(await pipeline, next),
  return: async () => inTurn(await pipeline, close),
});
```

```ts
const ids = fetchIds(); // a Promise that resolves to the ids at 10 ms
await Yielded(ids).return();
```

Measured (`tests/runner.test.ts`). No runner is started: there is nothing to read.

| ms  | Caller           | Source                                   |
| --- | ---------------- | ---------------------------------------- |
| 0   | calls `return()` | pending: not opened                      |
| 10  |                  | resolves, is opened, and returned unread |
| 10  | `{ done: true }` |                                          |

What changed, all three for a Promise of a source only:

- **`return()` before a read waits for the Promise**, opens what it resolves to and returns it, so a source that holds something is closed. Before, it resolved at once and the source was never opened.
- **An operator that needs no item waits too**: `take(0)` over a Promise that never settles stays pending, where it gave `[]`. An abort ends it, with the signal's reason (`untilAborted`).
- **After the Promise rejects, every `next()` and `return()` rejects with its error**, each time. Before, the first one did and the later ones gave `{ done: true }`.

Unchanged: a Promise that rejects and is never read is no unhandled rejection, an abort while the Promise is pending rejects with the reason and the source is never opened, and what resolves to no source rejects with a `TypeError`.

- Tests: `tests/runner.test.ts`, "the source": "return() before a read waits for a Promise of a source, and returns what it resolves to", "take(0) waits for a Promise of a source too, until an abort" and "after a Promise of a source rejects, every next() and return() rejects with its error".

### 16. A Promise of a source is not a source

Decided by the maintainer on 2026-12-20, the day decision 15 was made: "I don't want to accept promises of sources".

A source is an iterable, an iterator or an async iterable. A `Promise` of one throws a `TypeError` when `Yielded` is called, in its types too. The caller awaits it.

```ts
Yielded(fetchIds(), Yielded.map(load)); // TypeError, where it is written

const ids = await fetchIds(); // resolves at 10 ms
await Yielded(ids, Yielded.map(load)).toArray();
```

With one runner, 2 ids and a `load` of 20 ms, timed once with a script, not by a test:

| ms  | Caller                       | Runner A |
| --- | ---------------------------- | -------- |
| 0   | awaits `fetchIds()`          |          |
| 10  | calls `Yielded`, `toArray()` | load 1   |
| 30  |                              | load 2   |
| 50  | the array                    | done     |

- The pipeline's data is made when `Yielded` is called, with the source opened: `next` and `return` are `inTurn(pipeline, next)` and `inTurn(pipeline, close)`, with nothing to await first. `untilAborted` is gone.
- What decision 15 and the code after it brought goes with it: a `return()` or a `take(0)` that waits for a Promise, a pipeline that rejects each time after its source's Promise did, and a source opened only on the next microtask.
- A pipeline over a signal that is aborted already returns a source that was given open, at its first read.

**What can't be said any more:** an abort that interrupts the wait for the source. That wait is the caller's own `await` now, before there is a pipeline.

- Tests: `tests/runner.test.ts`, "a Promise of a source is not a source: it throws a TypeError when Yielded is called", and `tests/types.test.ts` for its type.

### 17. An operator is an object that says its limits

Decided 2026-12-20: "We should return some kind of of object with function init and the limitations this operator has for-example concurrency: 1 etc." It came from the runner prototype, where every operator had `concurrent` copies in `"unordered"`: "some work's should not be duplicated such as take and takeWhile".

```ts
export function take<T>(count: number): ICreateOperator<T> {
  const size = toCount("take", count);
  return {
    // It counts its items, which one copy does alone.
    concurrent: 1,
    init: function initTake() {
      let left = size;
      return async function* runTake() {
        /* … */
      };
    },
  };
}
```

- `ICreateOperator` is `{ init, concurrent? }`. `init` is what the operator's second level was, with the same `({ signal, order })`. `concurrent` is the most copies of the operator that may run at once, named after the pipeline's option.
- `take`, `takeWhile`, `drop`, `dropLast` and `batch` say `concurrent: 1`. `mapPairwise` doesn't: it has a callback, and decision 3 accepted its loose pairs in `"unordered"`.
- **Nothing limits by it yet.** The shared path (`runner/pipeline.ts`, `runner/line.ts`) still copies every operator, so the five keep what makes them safe with copies: what they share, `take` counting on arrival, `batch` counting its copies, and `assertIsOnePerStep`. The runner prototype reads it: `initWorks` takes each operator's limit and starts no more copies of it, so `map, drop(1), take(4), map` in `"unordered"` with 3 copies started 3, 1, 1 and 3 generators and gave 4 items.
- The pipeline's options are an object too. `isOperator` tells an operator by its `init`, and `Opt` in `overloads.ts` has `init?: never`: without it a shorter overload took a last operator of the wrong type for the options, since both have `concurrent`, and the type error was lost.
- An argument that isn't an operator throws a `TypeError` that says so, where it was "operator is not a function".

**It touches decision 2**: once a pipeline starts one copy of `batch` and `takeWhile`, they see their items one at a time in every order, and in source order in the ordered ones, so they would not have to refuse "many-per-step". That is not changed here.

### 18. "one-per-step" and "unordered" run on runners over one array of work

**Changed by decisions 32, 35 and 44:** a work is a job (`PipelineJob`), the runners are plain functions that `createPipelineGenerator` calls, and they are named `runOnePerStep` and `runUnordered`.

Decided 2026-12-21: "we should use initWork and start work for one-per-step and unordered. Let's consider later how we could also use this for many-per-step". Decision 20, of the same day, replaces two things below: the count in the rule for reading the source, and the runners that are started again at each read. The files it names are now in `runner/works/` and `runner/lines/`. `createPipeline` gives both orders to `runWorks` (`runner/runner-prototype.ts`), which starts the works (`initWorks`) at the first read and runs `concurrent` runners (`startWork`) over them. "many-per-step" keeps the lines of `runner/pipeline.ts`.

`works[step][copy]`: the last operator's copies first, the source's one work last. In "one-per-step" an operator has one copy; in "unordered" it has `concurrent`, or as many as it says itself (decision 17).

What the tests asked of the runner, beyond moving items:

- **The source is read only when its item has a place**: an operator right after it waits for one, and fewer than `concurrent` operators have an item. So `take(2)` reads two items.
- **An error comes after the items that are further down than it**, as with one item at a time, and after a failure nothing new is begun: no read of the source, and only operators after the failed one are given items.
- **A message that isn't `READ` or `WRITE`** is the operator's failure, a `TypeError`.
- **An abort** rejects the read that is running at once. The works are closed without waiting for them, also ones that only then finish starting.
- **A pipeline that was never read** has no works: its `return()` closes the source itself.

A runner ends when it finds nothing to do and no call to wait for, as when the reader holds an item, and `runWorks` starts runners again at the next read. That makes a slow reader slower than before in "one-per-step": 6 items, three steps of 20 ms, a reader that takes 50 ms an item.

| `concurrent`          | before | runners |
| --------------------- | ------ | ------- |
| 1                     | 690 ms | 700 ms  |
| `[2, "one-per-step"]` | 470 ms | 560 ms  |
| `[3, "one-per-step"]` | 480 ms | 520 ms  |
| `[2, "unordered"]`    | 400 ms | 400 ms  |
| `[3, "unordered"]`    | 370 ms | 380 ms  |

With a reader that takes its items at once the times are the same as before, and so is the most callbacks at once (1, 2, 3).

### 19. An operator awaits what it writes, and `takeWhile` and `batch` are one copy

Decided 2026-12-21. It replaces decision 8, the part of decision 10 about `takeWhile` and `batch`, and for `"unordered"` decision 2.

> We can just change the type of CreateOperator? From: `IRunOperator<Awaited<TIn>, TOut>` To `IRunOperator<TIn, TOut>`
>
> Can we now accept promises as takeWhile and batch callback? Do we still need to keep track of copies++; insider batch?
>
> I would assume that anywhere where concurrent is 1 we don't need to hold variables scoped outside of run<operator>?

```ts
// map awaits what its mapper returns, and its type says so.
export function map<TIn, TOut>(
  mapper: (next: TIn, index: number) => TOut,
): ICreateOperator<TIn, Awaited<TOut>> {
  return {
    init: function initMap() {
      let index = 0;
      return async function* runMap() {
        while (true) {
          const next = yield { type: "READ" };
          yield { type: "WRITE", data: await mapper(next, index++) };
        }
      };
    },
  };
}
```

- **The runner awaits nothing an operator writes** (`#call`), and `ICreateOperator<TIn, TOut>` reads `TIn`, not `Awaited<TIn>`. `map`, `mapPairwise`, `flatMap` (each item of what its mapper returns) and `flat` (each item of an array) await before they write, and are typed `Awaited`. An operator written by hand that writes a `Promise` gives the next one that `Promise`, and its type says so. The reader still gets no `Promise`: the pipeline is an async generator, whose `yield` awaits.
- **`takeWhile` and `batch` await their predicate**, typed `=> boolean | Promise<boolean>`. With `concurrent: 1` there is one generator of each, which is in a call while it waits, so no other item gets to it.
- **They run in `"unordered"` too**, on the items in the order they get to them: `takeWhile` stops at the first item to fail that arrives. They still refuse `"many-per-step"` (`assertIsOneCopy`, which was `assertIsOnePerStep`), because that order doesn't limit by `concurrent: 1` yet. **Since decision 21 they run in it.**
- **What they remember is inside the generator**, and `batch` no longer counts its copies. `take`, `drop` and `dropLast` keep theirs in `init` until `"many-per-step"` limits by `concurrent: 1` as well: it still starts `concurrent` copies of them.
- `"many-per-step"` still awaits a written `Promise` itself (`call` in `runner/line.ts`). That changes nothing for the library's operators, which no longer write one.
- **`flatMap` reads async results too** (asked the same day: "Make sure flatMap works also with async iterators async generators etc and they are deeply awaited in practice and in typing"). Its mapper may return an iterable or an iterator, sync or async, or a `Promise` of one, and every `Promise` on the way is awaited: `ICreateOperator<TIn, Awaited<TOut>>`. Before, an async generator made it loop without end.

Measured with a slow `map` before them and 12 items: the predicate of each runs one call at a time with `concurrent` 1, `[3, "one-per-step"]` and `[3, "unordered"]`. `takeWhile(async n < 6)` gives 1 to 5 in the first two and `2, 1, 3, 5, 4` in `"unordered"`; `batch` in groups of 3 gives `[1,2,3] [4,5,6] [7,8,9] [10,11,12]` and, in `"unordered"`, `[2,3,1] [4,5,6] [7,10,8] [11,12,9]`.

### 20. A runner takes no count, and the runners' loop waits on their pending calls

**Changed by decision 35:** a runner still takes no count, but it has no loop of its own any more. The one loop is `createPipelineGenerator`'s, and it waits for a job to say that its call has answered, not on a race of pending calls.

Decided 2026-12-21, by the maintainer's own edits to the runner and these words: "startWork should not be needing concurrent parameter", and of the loop that drove the runners in decision 18, "To my understanding we should not need this code", "Should be something simple as this". It replaces two things decision 18 says: the count in the rule for reading the source, and the runners that are started again at each read.

**A runner takes no count.** The source was read one item too far because the last operator was called again without waiting for its answer: `take(2)` had not said it was done when the runner looked at the source. Waiting for that answer is the limit, since a runner that waits does nothing else:

```ts
// src/runner/works/startWork.ts
        yield data;
        await write.next(); // was: void write.next()
        continue;
// …
        const isWanted = notEmptyArray(getAt(readWork, source.index - 1));
        if (isWanted) { // was: isWanted && busy.length < concurrent
          void source.next();
```

**The loop** calls every runner that has no call pending, and waits for the first pending call to answer. A call stays in `pending` until it answers, so no runner is called twice, a runner's error is found in whichever round it comes, and an abort ends the wait:

```ts
// src/runner/works/runWorks.ts
while (generators.length) {
  for (const generator of generators) {
    if (pending.has(generator)) continue;
    pending.set(
      generator,
      generator.next().then((result) => {
        pending.delete(generator);
        if (result.done) removeAt(generators, generators.indexOf(generator));
        else resolved.push(result.value);
        return result;
      }),
    );
  }
  await Promise.race([...pending.values(), aborted.promise]);
  signal.throwIfAborted();
  const results = resolved;
  resolved = [];
  yield * results;
}
```

Measured on the way to it: a wait of its own per round (`new Promise` with that round's `resolve`) hung when a runner returned while the others still had a call pending, and lost an error that came in a later round; racing the runners themselves instead of their calls never let a timer fire.

**What changed, measured** (6 items, three steps of 20 ms):

- A reader that takes its items at once: the same as before, 380, 210 and 170 ms with `concurrent` 1, 2 and 3 in "one-per-step", and 190 and 130 ms with 2 and 3 in "unordered". The most callbacks at once is still 1, 2 and 3.
- The source is read as far ahead of a slow reader as before: 20 reads for 20 items in "one-per-step", and 24 with `[3, "unordered"]` (22 before).
- A reader that takes 50 ms an item is slower with this loop than with the one of decision 18. Taking the count out of the runner changes nothing in it.

| `concurrent`          | decision 18 | this loop |
| --------------------- | ----------- | --------- |
| 1                     | 690 ms      | 700 ms    |
| `[2, "one-per-step"]` | 570 ms      | 630 ms    |
| `[3, "one-per-step"]` | 530 ms      | 620 ms    |
| `[2, "unordered"]`    | 400 ms      | 500 ms    |
| `[3, "unordered"]`    | 380 ms      | 430 ms    |

**Decided the same day:**

- A check of what the types already forbid stays in the operators and on `Yielded`'s own arguments, and goes from `createPipeline`: "The type error on operators are ok", "but not in createPipeline". The check that an operator's `init` returns a function is removed. `assertIsSource`, `assertIsOperator` and `assertIsAbortSignal` stay: "Keep them".
- `PipelineWork` keeps what its generator answers as it is ("I simplified \"#call\" method"), once it is checked: `this.result = asYieldedResult(await answering)`. An answer that isn't done, a `READ` or a `WRITE` is the operator's failure, the `TypeError` of decision 18 (`unexpectedMessage`). Without the check, a bare `yield` over `[1, 2, 3]` gave `[]`.
- `ignoreWritten` is removed, from both ways a pipeline runs: "Let's remove ignoreWritten". It took a `Promise` that a generator wrote while or after it was dropped, so that its rejection wasn't unhandled. No operator of the library writes a `Promise` any more (decision 19), and no test fails without it. What it still caught, measured: a user-written operator that writes a rejecting `Promise` from a `finally` block while it is closed now leaves an unhandled rejection, one with `concurrent` 1 and two with `[2, "unordered"]` (one for each copy).
- An abort while the works are starting closed nothing: `works` was still empty when `runWorks` ended. `runWorks` now keeps the start as a `Promise` (`starting`) and closes what it gives once it is there. Measured with a first read of 20 ms and an abort at 5 ms: the read rejects at 6 ms, and the operator's copies and the source are closed afterwards, with `concurrent` 1, `[3, "one-per-step"]` and `[3, "unordered"]`.
- The code is in two folders, one for each way a pipeline runs: `runner/works/` for "one-per-step" and "unordered", `runner/lines/` for "many-per-step". `PipelineWork` has its own file, with what the runners ask about a work as its static methods, and what they ask about a result is in `utils/iteratorResult.ts`.

**Not done, and not decided** (they are in "Open" too):

- The slow reader, in the table above.

### 21. "many-per-step" runs on the works too, with a runner of its own, and `batch` and `takeWhile` run in it

**Changed by decision 36:** a copy that is done ends its step in every order, and the pipeline does it, not the runner.

Decided 2026-12-21. The maintainer asked for a try first: "let's play around with the idea can we with small changes or by generalizing startWork make it work for also for many-per-step", then "Alternatively could we maybe write and other startWork with same argument's (matrix) and it could take care of it's work". The try was one `startWork(works, order)`. The decision: "Please apply the changes to new function startWork2", and for `batch` and `takeWhile`, "Allow them".

`createPipeline` gives every order to `runWorks`, which starts `startWork2(works)` for "many-per-step" and `startWork(works)` for the other two. `initWork` gives an operator `concurrent` copies in "many-per-step" as in "unordered", or as many as it says itself, so `concurrent: 1` holds in every order.

`startWork2` is `startWork` with five differences. The first three are what the order is:

- **Only a step's oldest item goes on.** A copy is moved behind the others of its step when it gets an item (`moveToEnd`, at first `toEnd`), so the oldest is the first copy that doesn't wait for one. While that one is still in its call, nothing of its step goes on.

  ```ts
  // src/runner/works/startWork2.ts
  function oldestWrite(): PipelineWork[][] {
    return works.map((group) => {
      const oldest = group.find((work) => !PipelineWork.isRead(work));
      return oldest && PipelineWork.isWrite(oldest) ? [oldest] : [];
    });
  }
  ```

- **A runner whose item waits for an older one stays with it** (`isHeldBack`): the source isn't read meanwhile, so the pipeline holds `concurrent` items, as the lines did. Without it, with `concurrent` 3 and 6 items through a `check` of 20 ms, a `fetch` of 60 and a `save` of 20 (`tests/traces.test.ts`), item 4 was checked at 80 ms and the last item was done at 220 ms; with it at 100 and 200, as before.
- **After a failure, an earlier item of the failed step comes out before the error**, as the items further down do.

The other two would do for every order, and are only in `startWork2` so far:

- **An item on its way to the reader counts as a call** (`PipelineWork.give()`). The other runners then wait for it. Without it they found nothing to do and no call to wait for, and ended for good: in the same trace one runner was left after 100 ms, and the last item was done at 400 ms.
- **A copy that is done ends its step**: what is above it is closed, and its copies that still wait for an item are now last and are told the end. Before, a copy that waited was given item 4 after another copy had returned at item 2 (`tests/orders.test.ts`, "its copies that wait for an item get none").

**Measured** (6 items, three steps of 20 ms; a reader that takes its items at once, and one that takes 50 ms an item):

| `concurrent` | lines, at once | `startWork2`, at once | lines, slow reader | `startWork2`, slow reader |
| ------------ | -------------- | --------------------- | ------------------ | ------------------------- |
| 1            | 390 ms         | 390 ms                | 690 ms             | 690 ms                    |
| 2            | 200 ms         | 200 ms                | 400 ms             | 400 ms                    |
| 3            | 130 ms         | 130 ms                | 370 ms             | 390 ms                    |

The most callbacks at once is 1, 2 and 3 in both. 700 random pipelines with `concurrent` 2 and 4 in "many-per-step" among the orders gave the right items in the right order, with no unhandled rejection. The three abort tests that failed on the lines (decision 20's commit) pass.

**`batch` and `takeWhile` run in "many-per-step"**: "Allow them". They say `concurrent: 1`, which now gives them one copy there, so `assertIsOneCopy` and `utils/order.ts` are gone, and `Yielded(…)` no longer throws for them. Over 1 to 9 behind a `map` that takes `(n % 3) * 7` ms, with `concurrent` 2, 3 and 4: `batch` in pairs gives `[1,2] [3,4] [5,6] [7,8] [9]`, and `takeWhile(async n < 6)` gives 1 to 5. Before, with more than one copy, `batch` gave `[1,4] [2,5] [3,6] [7] [8] [9]` (measured for decision 19). Their predicates run one call at a time while the `map` before them has three items at once (`tests/orders.test.ts`).

**The lines are deleted** ("Delete and push"): `runner/lines/`, 979 lines, with what only they used: the half of `createPipeline` that started them, `close` and `fail` in `runner/protocol.ts`, and `tryCatch`. No operator is thrown at any more: one is closed with `return()` whatever ended the pipeline.

**What the try showed about one function for all orders**: `startWork(works, order)` passed the same tests, with the three order rules behind `order === "unordered"`. With `give()` in it, a reader that takes 50 ms an item was faster in "one-per-step": 480 ms where it is 630 ms now, with `concurrent` 2 and 3.

### 22. Each order has a runner of its own, named after it

**Changed by decision 44:** the runners are `runOneAtATime`, `runOnePerStep`, `runManyPerStep` and `runUnordered`.

Decided 2026-12-22. "one-per-step" got its own runner from the maintainer: "I created a separate logic for startOnePerStep". Then: "Let's rename startWork to startUnordered" and "Let's rename startWork2 to startManyPerStep". Decisions 18, 20 and 21 above say `startWork` and `startWork2`, the names of their day.

```ts
// src/runner/works/runWorks.ts
generators.push(
  options.order === "many-per-step"
    ? startManyPerStep(works)
    : options.order === "one-per-step"
      ? startOnePerStep(works)
      : startUnordered(works),
);
```

- `startOnePerStep`: each step has one copy, so a runner reads `works` as a flat list of its own, one work a step, and asks that list directly.
- `startUnordered`: what a runner looks for each time round (a work that is done, one that failed, those that wait for an item, those that hold one, the calls) is found by one pass over the works, `groupWork` in `utils.ts`. It is a generator behind getters, so the pass goes only as far as what is asked. The maintainer keeps it so: "Dont change the generator implementation to non generator".
- `startManyPerStep`: as decision 21 has it.

Thousands of items a second, 20,000 items through five plain `map` steps, the best of five runs:

| `concurrent`          | one runner for both orders (decision 20) | a runner for each (this decision) |
| --------------------- | ---------------------------------------- | --------------------------------- |
| 1                     | 117                                      | 202                               |
| `[2, "one-per-step"]` | 109                                      | 184                               |
| `[4, "one-per-step"]` | 64                                       | 94                                |
| `[2, "unordered"]`    | 96                                       | 40                                |
| `[4, "unordered"]`    | 69                                       | 32                                |

"unordered" got slower with `groupWork`: as one plain loop with no generator it measured 115 and 90.

### 23. An operator's own limit is `copies`

**Changed by decision 38:** it is `maxConcurrent`, and one that is no integer from 1 to 50 is a `RangeError`.

Decided 2026-12-22: "Let's rename this option's name", "'concurrent' to 'copies'". `concurrent` is the pipeline's option only. Decisions 17 to 21 above say `concurrent: 1` of `take`, `takeWhile`, `drop`, `dropLast` and `batch`, the name of their day.

```ts
// src/operators/take.ts
return {
  // It counts its items, which one copy does alone.
  copies: 1,
  init: function initTake() {
    /* … */
  },
};
```

### 24. `startUnordered` asks the works directly, as `startManyPerStep` does

Decided 2026-12-22. This replaces `groupWork` of decision 22. The maintainer, shown the file without it: "Otherwise the looks good to me: findWork should be moved to utils."

`groupWork` made one lazy pass over the works, a generator behind getters. Its laziness saved nothing in a normal round: the first thing a round asks for is the done work, and when no copy is done that getter walks every work to the end. `startUnordered` now has the shape of `startManyPerStep`, with one entry per step:

```ts
// src/runner/works/startUnordered.ts
const doneWork = findWork(works, PipelineWork.isDone); // a copy that is done leaves its step
const output = findWrite(works[0]); // any item of the last operator goes to the reader
const thrownWork = findWork(works, PipelineWork.isThrown); // a failure is thrown once no item is ahead of it
const writes = works.map(findWrite); // of each step, an item that is ready
const reads = works.map(findRead); // of each step, a copy that waits for an item
```

- `findWork` and `findRead` are in `runner/works/utils.ts`, for both runners.
- `findWrite` is `startUnordered`'s own, below the function: any copy of the step whose item is ready. It is the one line that differs from "many-per-step", which takes only the item its step got first (`findNotRead`, then `asMaybeWrite`).

Thousands of items a second, 20,000 items through five plain `map` steps:

| `concurrent`       | with `groupWork` | asking the works directly |
| ------------------ | ---------------- | ------------------------- |
| `[2, "unordered"]` | 40               | 124                       |
| `[4, "unordered"]` | 28               | 70                        |

The file went from 203 lines to 86.

### 25. A pipeline's methods close over it: no `this`

Decided 2026-12-22: "I don't like that we use 'this'", and, shown the version below, "Apply it". The pipeline was an object with `next` and `return` of its own on a shared prototype, `pipelineMethods`, whose methods reached the pipeline through `this`. Decision 15's code block shows that line as it was.

```ts
// src/runner/pipeline.ts, below `createPipeline`
function toPipeline(iterator): IYieldedPipeline<unknown> {
  const pipeline = {
    ...iterator,
    [Symbol.asyncIterator]: () => pipeline,
    [Symbol.asyncDispose]: async () => void (await iterator.return()),
    ...Object.fromEntries(
      resolvers.map(([name, resolver]) => [
        name,
        async (...args: unknown[]) => {
          try {
            return await resolver(pipeline, ...args);
          } catch (error) {
            await iterator.return().catch(ignoreError);
            throw error;
          }
        },
      ]),
    ),
  };
  return pipeline as unknown as IYieldedPipeline<unknown>;
}
```

- **A method works apart from its pipeline.** `const { toArray } = Yielded(…)` resolves; before, it rejected with a `TypeError`, because `this` was lost.
- **The resolvers are the pipeline's own properties**, so `Object.keys(pipeline)` lists them.
- **Each `Yielded(…)` call makes its own 21 functions.** Measured over 200,000 calls, the best of five runs:

| What                                | on the prototype | closing over it |
| ----------------------------------- | ---------------- | --------------- |
| `Yielded([1, 2, 3], map)`, not read | 0.45 µs          | 2.1 µs          |
| `Yielded([1, 2, 3], map).toArray()` | 10.1 µs          | 12.1 µs         |

Nothing is added per item. The cost shows only where very many tiny pipelines are made, such as one per item in a `flatMap` callback.

### 26. A function that makes something is named `create…`

Decided 2026-12-22: "I think startManyPerStep etc should be named something like createManyPerStepRunners", "`runWorks` should be rename to something like createPipelineGenerator", "`initWork` should be named as createWorkLanes", "Choose the method to call before the if loop" and "Probably initWork should be all in same place where we have the current runWorks". The decisions above keep the names of their day:

| Before             | Now                       | In                           |
| ------------------ | ------------------------- | ---------------------------- |
| `startOnePerStep`  | `createOnePerStepRunner`  | `createOnePerStepRunner.ts`  |
| `startUnordered`   | `createUnorderedRunner`   | `createUnorderedRunner.ts`   |
| `startManyPerStep` | `createManyPerStepRunner` | `createManyPerStepRunner.ts` |
| `runWorks`         | `createPipelineGenerator` | `createPipelineGenerator.ts` |
| `initWork`         | `createWorkLanes`         | `createPipelineGenerator.ts` |

- **The runners are named in the singular**: one call makes one runner, and `createPipelineGenerator` calls it `concurrent` times.
- **`initWork.ts` is gone.** `createWorkLanes` and what it uses (`createPipelineWorkMatrix`, `getOperatorWorkCopiesCount`, `sourceToOperator`) are below `createPipelineGenerator`, its one caller.
- **The order's runner is chosen once**, before the loop:

```ts
// src/runner/works/createPipelineGenerator.ts
const createRunner =
  options.order === "many-per-step"
    ? createManyPerStepRunner
    : options.order === "one-per-step"
      ? createOnePerStepRunner
      : createUnorderedRunner; // the order's own
for (let i = 0; i < options.concurrent; i++) {
  generators.push(createRunner(works));
}
```

### 27. The folders: `pipeline/`, `runners/` and `protocol.ts`

**Changed by decision 44:** `PipelineJob.ts` and `result.ts` are in `pipeline/`, with `lanes.ts`.

Decided 2026-12-22: "the runner folder is actually about the pipeline and the runners are inside works", "Maybe move the runners to top folder under runners", "Also the utils are a bit of a mess", "`assertIsCallback` … maybe muve that util to there as 'utils'" "toCount is badly named asCount would be better. I would also propose we move it to operators/utils.ts" and "I think findRead and findWork should be in a file under runners as runnerUtils.ts". The decisions above keep the paths of their day:

| Before                                                 | Now                                                |
| ------------------------------------------------------ | -------------------------------------------------- |
| `runner/pipeline.ts`                                   | `pipeline/createPipeline.ts`                       |
| `runner/works/createPipelineGenerator.ts`              | `pipeline/createPipelineGenerator.ts`              |
| `runner/options.ts`, `runner/source.ts`                | `pipeline/options.ts`, `pipeline/source.ts`        |
| `runner/protocol.ts`                                   | `protocol.ts`                                      |
| `runner/works/PipelineWork.ts`                         | `runners/PipelineWork.ts`                          |
| `runner/works/create…Runner.ts`                        | `runners/create…Runner.ts`                         |
| `runner/works/utils.ts`                                | `runners/runnerUtils.ts`, with `isNotNil`          |
| `utils/iteratorResult.ts`                              | `runners/result.ts`                                |
| `utils/callback.ts`, `utils/count.ts`                  | `operators/utils.ts`, where `toCount` is `asCount` |
| `isIterable`, `isAsyncIterable`, `isIterator` (source) | `utils/iterable.ts`                                |

- **A folder's own helpers are in the folder**: `operators/utils.ts` and `runners/runnerUtils.ts`. The top `utils/` has only what more than one folder uses: `array.ts`, `error.ts` and `iterable.ts`.
- **The folders use each other one way**: `pipeline/` starts the runners, and `runners/` knows nothing of `pipeline/`. So `PipelineWork.ts` and the checks of what a generator said (`result.ts`) are with the runners, and `protocol.ts` is beside `types.ts`, since the operators, the runners and the pipeline all read it.
- **The resolvers take their argument checks from `operators/utils.ts`**: `assertIsCallback` is also called by `find`, `reduce`, `forEach` and the others, and `asCount` by `toLast`.
- **Each to its one caller**: `assertIsAbortSignal` to `options.ts` and `doneResult` to `flatMap.ts`. `isNot` is gone: its one use was `PipelineWork.isNotRead`.
- **`asCount`**, as `asConcurrentCount` and `asCountAndOrder` in `options.ts`: it checks a number and gives it back.

### 28. An operator is a function: `() => ({ run, copies? })`

**Changed by decisions 38 and 39:** it is `() => ({ run, maxConcurrent? })`, and the function is called when `Yielded(…)` is called, not at the first read.

Decided 2026-12-22: "Move the object return to init", with `dropLast` written out, and "Note held probably does not need to be defined at init scope since run will only be called once". The maintainer then took the options away from it too: `ICreateOperator` is `() => { run; copies? }`, where `init` got `({ signal, order })`.

```ts
// before: src/operators/dropLast.ts
return {
  copies: 1,
  init: function initDropLast() {
    const held: T[] = [];
    return async function* runDropLast() {
      while (true) {
        held.push(yield { type: "READ" });
        if (held.length > size) yield { type: "WRITE", data: held.shift()! };
      }
    };
  },
};

// now
return function initDropLast() {
  return {
    copies: 1,
    run: async function* runDropLast() {
      const held: T[] = [];
      while (true) {
        held.push(yield { type: "READ" });
        if (held.length > size) yield { type: "WRITE", data: held.shift()! };
      }
    },
  };
};
```

- **What an operator with `copies: 1` remembers is inside `run`**: `take`, `drop` and `dropLast` now, as `batch` and `takeWhile` already. The others keep it in the function, where their copies share it.
- **An operator is a function and the options are an object**, so `isOptions` and `compose` no longer ask `isOperator` about an object.
- **An operator isn't told the signal or the order.** No operator of the library read them. The test "gives its operators the pipeline's order, however deep it is" is removed with them.
- **A function that is no operator is found later.** Any function passes `assertIsOperator`:

| `Yielded([1, 2], (n) => n * 2)` | With `{ init }`                                                  | Now                                |
| ------------------------------- | ---------------------------------------------------------------- | ---------------------------------- |
| when called                     | `TypeError: an operator must be an object with an init function` | accepted                           |
| at the first read               |                                                                  | `TypeError: run is not a function` |

A string, a number or an object that isn't the last argument still throws when `Yielded(…)` is called.

### 29. A pipeline that has enough waits for its source to close, also during a read

**Changed by decision 34:** that holds for a pipeline that ends with no failure. After a failure or an abort nothing is waited for. **Changed again by decision 45:** after a failure the closes are waited for, and only the caller's abort waits for nothing.

Decided 2026-12-23: shown the fix and what it costs, "apply the fix I'll check how that looks after that and decide then", and then "Push the current changes". Before, a source in the middle of a read was closed in the background once that read had answered: the pipeline didn't wait for it, and an error of its `return()` was dropped.

```ts
// src/runners/PipelineWork.ts, in close()
if (this.isSource) return this.#generator.return(); // in the middle of a read it closes once that has answered: waited for too, so its error isn't lost
```

Measured with an async source that takes 40 ms a read, `map`, `take(1)` and `concurrent: 3`, runners A and B:

```text
  0 ms   A reads item 1
 40 ms   item 1 answers and A takes it on; B reads item 2 ahead
 43 ms   take has its item and closes the source, which is in B's read
         before: [1] is given here
 80 ms   B's read answers, and the source closes
 84 ms   now: [1] is given here
```

- **It contradicts** the test "a stop after the block doesn't wait for a read that is running" (`tests/furthest.test.ts`, 2026-12-17), which now reads "a stop after the block waits for a read that is running: its source is closed by then". The rule wasn't held everywhere: `"one-per-step"` and `"unordered"` waited for that read already when a `take` had enough; `"many-per-step"` and the resolvers that leave early (`first`, `find`) didn't.
- **What it gives:** the error of a source's `return()` reaches the caller in every order, as it does with the native helpers over a sync source, and the source is closed by the time the result is given.
- **What it costs:** where a pipeline read ahead, it ends one read later: 43 ms became 84 ms above, a `find` 84 ms became 124 ms, and a callback's error 43 ms became 85 ms. A source whose next read never answers keeps the pipeline from ending, in every concurrent order. An abort still ends it at once, and nothing waits for the source then.
- **A step that closed the source keeps that close** (`#closingAbove` in `PipelineWork`): with `take(5), dropLast(1), take(3)` the second `take` threw the first one's failed close away, in all three concurrent orders.
- **Not in it then:** an operator's own close wasn't waited for and its error was dropped, the inner iterator of a `flatMap` included. Decision 30 changes that.

### 30. Closing behaves as `Iterator.from(…)` does: an operator's close is waited for, and its error is thrown

**Changed again by decision 45:** after a failure each close is waited for too, and what it throws is dropped; only the caller's abort waits for none. **Changed by decision 34:** that holds for a pipeline that ends with no failure. After a failure or an abort every generator is told to return, and none is waited for.

Decided 2026-12-23. Shown that an operator's close wasn't waited for and what waiting costs, the maintainer: "It is more important that it behaves as Iterator.from(...)". On the `catch` that dropped the error: "Do we really want this catch or could we remove it?", and, shown it removed, "Looks good".

```ts
// tests/operators.test.ts: the native helpers throw, and so does Yielded now
function* letters() {
  try {
    yield "a";
    yield "b";
  } finally {
    throw closeFailed; // closing it fails
  }
}
Iterator.from([1]).flatMap(letters).take(1).toArray(); // throws closeFailed
await Yielded([1], Yielded.flatMap(letters), Yielded.take(1)).toArray(); // rejects with closeFailed; it gave ["a"]
```

```ts
// src/runners/PipelineWork.ts
close(): Promise<unknown> | undefined {
  if (this.#closed) return undefined;
  this.#closed = true;
  return Promise.all([this.#closeOperator(), this.#closingAbove]);
}

async #closeOperator() {
  for (;;) {
    const answer = await this.#generator.return(); // one that yields in a `finally` block takes more than one return
    if (answer.done) return;
  }
}
```

Before, `close()` returned the source's close and started an operator's with `void`, and `#closeOperator` caught every error: "Nobody needs what it has, its error included". The `catch` was there only because nothing waited for that call. The source and an operator are closed the same way now.

What it costs, with `map` where item 1 takes 10 ms and the others 200 ms, `first()` and `concurrent: 3`, runners A, B and C:

```text
  0 ms   A, B and C each start a callback: items 1, 2 and 3
 10 ms   item 1 answers, and first() has its item
         before: 1 is given here
200 ms   the callbacks of items 2 and 3 answer, and their map closes
201 ms   now: 1 is given here
```

- **The rule:** where the native helpers have an answer, it decides, before speed. A sync pipeline that ends early closes what is open, waits for it and throws what closing throws.
- **It contradicts** the comment `close()` had, "Not waited for: one in the middle of a callback closes once that has answered", and what was left of the rule decision 29 reversed for the source.
- **Who waits longer:** `first()`, `find()` and a callback's error in `"many-per-step"` and `"unordered"`: 12 ms became 201 ms above. One item at a time and `"one-per-step"` are unchanged, and `take(1)` waited for the running callbacks already (203 ms before and after).
- **`#promise`, the work's call that hasn't answered, needs no wait of its own:** the language queues a `return()` behind a `next()` that is running, so waiting for the close waits for the call.
- **An abort** still ends the pipeline at once, and nothing waits then.
- **A pipeline that was never read** closes as the native helpers do too (`createPipeline.ts`): once, the iterator that was made of an iterable included, and `return()` throws what the source's `return()` throws.

### 31. What is open is closed in the order `Iterator.from(…)` closes it: from the reader's end up to the source, one after another

Decided 2026-12-23. The maintainer: "Another thing to consider also is to call the return of the operators in the same order it happen's in Iterator from? Is it source first and then operators or the other way around?", and, shown the fix, "You can apply it if that doesnt break anything".

```ts
// the native helpers, with a `flatMap` twice and `take(1)`
// closed in this order: inner of the second flatMap > inner of the first flatMap > source
// when more than one of them fails to close, the error is the first in that order, and the rest are closed too
```

```ts
// src/runners/PipelineWork.ts
static async closeInOrder(works: PipelineWork[]) {
  const errors: unknown[] = [];
  for (const work of works) {
    await work.close()?.catch((error) => errors.push(error)); // the rest are closed too
  }
  if (errors.length) throw errors[0]; // the one nearest the reader is the caller's
}
```

It is called from two places: `closeAbove`, when a step has enough and what is above it isn't needed, and the `finally` block of `createPipelineGenerator`, for every work that is left when the pipeline ends. Both gave their works to `Promise.all(…)` before, which told every one to close at once.

With a source and an inner iterator that each take 20 ms to close, `flatMap`, `take(1)`, one item at a time:

```text
  0 ms   take has its item: flatMap is told to close, and closes its inner iterator
         before: the source is told to close here too, and [1] is given at 22 ms
 20 ms   the inner iterator is closed: the source is told to close
 43 ms   the source is closed: [1] is given
```

- **Which error:** told at once, the close that failed first in time won, which was the source's: `Promise.all` rejects with the first rejection. Native throws the one nearest the reader.
- **What it costs:** closes that take time add up. 22 ms became 43 ms above, and 84 ms in `"many-per-step"` and `"unordered"` with `concurrent: 3`, where the three copies of `flatMap` are closed one after another too. A pipeline whose closes take no time is unchanged.
- **After an abort** every work is still told to close at once (`closeAtOnce`), and nothing is waited for: a callback that never answers would keep the source from being told otherwise.
- **The "one-per-step" runners share their works now**, as the runners of the other orders do. Each had a list of its own, so while one runner closed what was above a step that had enough, another went on with those works: with `take(0)` and `concurrent: [3, "one-per-step"]` the source was read once and returned twice. Told at once, those calls reached generators that were closed already and did nothing.
- **Not decided:** closing the copies of one step together and only the steps one after another, which would bring the 84 ms above to 43 ms.

### 32. A generator of a running pipeline is a job: `PipelineJob`

Decided 2026-12-23: "please rename PipelineWork to PipelineJob and all this work related variables ja functions to job". The decisions above keep the names of their day, so a "work" in them is a job:

| Before                       | Now                         | In                                     |
| ---------------------------- | --------------------------- | -------------------------------------- |
| `PipelineWork`               | `PipelineJob`               | `runners/PipelineJob.ts`               |
| `works`, `work`              | `jobs`, `job`               | the runners, `createPipelineGenerator` |
| `workMatrix`                 | `jobMatrix`                 | `createOnePerStepRunner.ts`            |
| `doneWork`, `thrownWork`     | `doneJob`, `thrownJob`      | the runners                            |
| `findWork`                   | `findJob`                   | `runnerUtils.ts`                       |
| `createWorkLanes`            | `createJobLanes`            | `createPipelineGenerator.ts`           |
| `createPipelineWorkMatrix`   | `createPipelineJobMatrix`   | `createPipelineGenerator.ts`           |
| `getOperatorWorkCopiesCount` | `getOperatorJobCopiesCount` | `createPipelineGenerator.ts`           |
| `sourceWork`                 | `sourceJob`                 | `createPipelineGenerator.ts`           |

Only the names changed. "Work" stays where it isn't a job: the items "in work at once", and a runner that "looks for other work".

### 33. One item at a time has a runner of its own, where nothing goes on before it is asked

**Changed by decision 35:** `runOneAtATime` is a plain function now (`runners/runOneAtATime.ts`), and the code below is how it was as a generator.

Decided 2026-12-23. `flatMap` read its inner iterator one item further than `Iterator.from(…).flatMap(…)` does, also with one item at a time. The first fix shown was a flag in `createOnePerStepRunner`, and the maintainer: "I have to be honest I don't understand this fix. Are you sure that that is the fix or are we fixing the symptoms here?" Offered a runner of its own instead: "Build the runner", then "I think one at the time should be always used when concurrent is 1 no matter the order. Not sure if we should throw or just use the one at a time if the order given does not make sence", and, shown both, "Apply it".

```ts
// the native helpers read two letters, then close the inner iterator
Iterator.from([1]).flatMap(letters).take(2).toArray(); // letters gives "a" and "b"
// read 2, closed 1

await Yielded([1], Yielded.flatMap(letters), Yielded.take(2)).toArray();
// before: read 3, closed 0. The third read found the end, so nothing was left to close
// now:    read 2, closed 1
```

The cause was one rule of the runners: an operator goes on as soon as its item is taken. For `map` that only means asking for its next item. For `flatMap` it means reading its inner iterator. The source had an exception ("read only when its item has a place"), an inner iterator had none.

```ts
// src/runners/createOneAtATimeRunner.ts
let index = 0; // the step that is asked: the last operator first
while (jobs.length) {
  const job = getFirst(getAt(jobs, index)); // each step has one copy
  if (job.error) throw job.error.reason; // nothing is ahead of it: every step after it waits for an item

  if (PipelineJob.isDone(job)) {
    const above = jobs.splice(index + 1).map(getFirst); // what is above a done step isn't needed
    if (above.length) {
      await job.closeAbove(above); // it is done again once they are closed, or it has failed
      continue;
    }
    jobs.splice(index); // it leaves too
    index--; // the step after it asked: it finds nothing above it now
    continue;
  }

  if (PipelineJob.isRead(job)) {
    if (index + 1 < jobs.length) index++; // it wants an item: the step above it is asked
    else await job.return(); // nothing is above it anymore: it is told the end
    continue;
  }

  if (PipelineJob.isWrite(job)) {
    const { data } = asWriteResult(job.result).value;
    job.result = undefined; // taken: it goes on only when it is asked again
    if (index === 0) yield data; // the last operator's item is the reader's
    else await getFirst(getAt(jobs, --index)).next(data); // the step after it asked for it
    continue;
  }

  await job.next(); // its item was taken, and now it is asked for the next one
}
```

```ts
// src/pipeline/createPipelineGenerator.ts, after the order's runner is chosen
if (options.concurrent === 1) createRunner = createOneAtATimeRunner; // whatever the order: nothing runs beside it, so nothing goes on before it is asked
```

`flatMap` over "a" and "b", then `take(2)`, with the one runner `A`:

```text
before, in createOnePerStepRunner            now, in createOneAtATimeRunner
A  inner is read: a                          A  inner is read: a
A  inner is read: b    <- nobody asked       A  take has a, the reader has a
A  take has a, the reader has a              A  the reader asks, take asks: inner is read: b
A  inner is read: the end   <- nobody asked  A  take has b, the reader has b
A  take has b, the reader has b              A  the reader asks, take has enough: inner is closed
A  take has enough: nothing is left to close
```

- **Why not in every order:** the first try made every operator wait to be asked, in every runner. "one-per-step" with four slow operators then ran 1 callback at once, not 4: an operator that goes on at once is what lets several runners work side by side. So with a count above 1 `flatMap` still reads one ahead, as the source does there.
- **Why not the flag:** `isAlone` gave `createOnePerStepRunner` two rules, chosen by the count. The runner of its own has one rule and none of the others': it makes one call at a time and waits for it, so no job is in a call while another is looked at, no failure has an item ahead of it, and the source is no special case.
- **A count of 1 takes any order.** This replaces "Throw for both" of decision 1: `[1, "unordered"]` and `[1, "many-per-step"]` threw a `RangeError`. With one item at a time every order gives the same, so the order says nothing that isn't so, and a count that comes from a setting can be 1. `asCountAndOrder` gives a count of 1 the order "one-per-step", whatever was given.
- **It brings back a runner for a count of 1.** `oneAtATime.ts` of `e62ff5a` was one, 160 lines, and was removed on 2026-12-20 when "one-per-step" took a count of 1 too (the last item of "Open"). This one is 34 lines of code over the same jobs as the other runners, and exists because one item at a time has a rule the others can't have.
- **What it costs:** nothing in time. 200,000 items through three operators, one at a time, took 516 ms and take 349 ms. The flag took 712 ms.
- **Measured beside the native helpers,** one item at a time: 12 pipelines with `flatMap` read and close their inner iterators and the source as native does. 5 of them differed before, each with `flatMap` followed by another step.
- **The tests:** "written out: flatMap reads its inner iterator only as far as needed" in `tests/operators.test.ts`. "one value goes down the pipeline at a time" in `tests/runner.test.ts` has the new order of the messages: no operator says `READ` again before the one after it asks.

### 34. A failure or an abort stops the pipeline at once, and nothing is waited for

**Changed by decision 45:** this holds for the caller's abort. After a failure everything is closed in order, and the error comes once it has closed.

Decided 2026-12-23 and 2026-12-24. After an error the runners went on with the items that were further down than it, and the error came after them. The maintainer: "So basically what you are saying that currently if there is something throw but below that is a flatMap that produces 1000 items those 1000 are processed before the thrown is thrown?", then "We want the awaiting to stop for the consumer immidiatelly on error. We want to throw the first error from everywhere if we try to proceed. Always look for error next", "Try to hook up all th errors to be passed to jobController. Forexample if passed signal gets aborted it reflects to jobController", "When error or aborted make sure that all the generators are returned but not awaited" and "when finished with no error make sure we wait for all generators to be returned successfully. If that fails then throw the first error instead".

```ts
// src/pipeline/createPipelineGenerator.ts
const jobController = new AbortController();
const stopped = jobController.signal;
const onAnswer = (job: PipelineJob, thrown?: { error: unknown }) => {
  if (thrown) jobController.abort(thrown); // a job that fails stops the pipeline
  staying.delete(job); // its runner is free
  wake();
};
stopped.addEventListener("abort", () => {
  everyJob.forEach(PipelineJob.closeAtOnce); // every generator is told to return, and nothing waits for it
  aborted.reject(stopped.reason.error);
  wake();
});
const onAbort = () => jobController.abort({ error: signal.reason }); // the caller's signal stops it the same way
```

```ts
try {
  for (;;) {
    if (stopped.aborted) throw stopped.reason.error; // always looked for first
    // …
  }
} catch (error) {
  jobController.abort({ error }); // what is thrown in here stops the pipeline too
  throw error;
} finally {
  if (!stopped.aborted) await PipelineJob.closeInOrder(everyJob); // with no error the pipeline ends once every generator has returned
}
```

`map(fetch)` with `concurrent: 3`, where `fetch(2)` throws after 20 ms and the others take 60 ms. Measured on a real clock, rounded to 10 ms:

```text
  0 ms  A  fetch(1) starts
  0 ms  B  fetch(2) starts
  0 ms  C  fetch(3) starts
 20 ms  B  fetch(2) throws
 20 ms     the source is returned
 20 ms     toArray() rejects with fetch(2)'s error
 60 ms  A  fetch(1) ends, and nobody takes its answer
 60 ms  C  fetch(3) ends, and nobody takes its answer
```

- **One controller.** A job's failure, the caller's `signal` and anything thrown in the loop all abort `jobController`, so there is one place that stops the pipeline and one error, the first.
- **Nothing is waited for after it.** A callback that is running is left to finish, and its generator returns at its next `yield`. A source in the middle of a read may never answer, so its close isn't waited for either. What fails after the stop is nobody's error.
- **With no failure everything is waited for.** The pipeline ends once every generator has returned, in the order of decision 31, and a return that fails is then the caller's error. This is what is left of decisions 29 and 30.
- **What it contradicts:** "the error comes after the items that are further down than it" (decision 20's loop, and `726f57f`, "Give the reader every item a runner handed over before an error"). Those items are not given any more.
- **The tests:** "every generator is told to return" in `tests/runner.test.ts`: "an error tells them all, and waits for none of them", "a pipeline that ends without an error waits until each has returned", "and a return that fails is then the caller's error".

### 35. The pipeline's generator owns the loop, and a runner is a plain function

Decided 2026-12-23. Each runner was an async generator with a loop of its own, which took out the jobs that were done and looked for errors itself. The maintainer: "I think the runners are too indemendent. The pipeline generator should control every loop and promise await instead of await after every loop", "Maybe they the runners dont need to be generator functions instead they could be just functions", "Every loop we call them again", and "Remove PipelineWorks from matrix in createPipelineGenerator so the runners do not need to take care of that. No error case handling in runners but that logic is purely catched in createPipelineGenerator".

```ts
// src/runners/runnerUtils.ts
/** What a runner did when it was called. The pipeline does the waiting and the giving. */
export type RunnerOutcome =
  | { type: "WAIT"; job: PipelineJob } // it made a call to this job, and stays with it until it has answered
  | { type: "WRITE"; data: unknown; job: PipelineJob } // the last operator's item, for the reader
  | { type: "IDLE" }; // nothing to do before a call has answered
```

```ts
// src/pipeline/createPipelineGenerator.ts, each time round
if (stopped.aborted) throw stopped.reason.error;

const done = findJob(jobs, PipelineJob.isDone);
if (done) {
  await Promise.race([aborted.promise, takeOut(done, jobs)]);
  continue;
}

const isRunnerFree = staying.size < concurrent;
const outcome = isRunnerFree && jobs.length ? run(jobs) : idle; // a free runner does the first thing it can
switch (outcome.type) {
  case "WAIT":
    staying.add(outcome.job);
    break;
  case "WRITE":
    yield outcome.data;
    if (stopped.aborted) break;
    void outcome.job.next(); // the reader asked again: the last operator goes on
    staying.add(outcome.job);
    break;
  case "IDLE":
    if (!staying.size && !findJob(jobs, PipelineJob.isCalling)) return; // no call is out: the pipeline is done
    await new Promise<void>((resolve) => (wake = resolve)); // until a call has answered, or the pipeline is stopped
}
```

`map(check)` then `map(save)` over 3 items with `concurrent: 2`, as the loop sees it. Written out by hand from the code above, not measured:

```text
round 1  A  run(jobs): the source is read                  -> IDLE, the loop waits
round 2  A  run(jobs): item 1 moves to check               -> WAIT, A stays with check(1)
round 3  B  run(jobs): item 2 moves to the other check     -> WAIT, B stays with check(2)
round 4     both runners stay with a call                  -> the loop waits
round 5  A  check(1) has answered: item 1 moves to save    -> WAIT, A stays with save(1)
```

- **A runner** is `(jobs) => RunnerOutcome`, with no loop and no `await`. Each call does one thing, the furthest down first, and says what it did.
- **The letters still hold.** A runner is free when fewer than `concurrent` jobs are in `staying`, and a job leaves it when its call has answered, so `A` and `B` above are the two places in `staying`.
- **What it contradicts:** decision 20's loop, which called every runner with no call pending and raced their pending calls. The rule that a runner takes no count stays.
- **What it costs:** 200,000 items through three operators take about 430 ms one at a time and about 750 ms in "many-per-step" with `concurrent: 4`.

### 36. A job that is done ends its step, in every order, and the pipeline takes it out

Decided 2026-12-23, with decision 35. Each runner had its own block for a job that was done, and they differed: "many-per-step" ended the step, and the other two waited until every copy had returned.

```ts
// src/pipeline/createPipelineGenerator.ts
async function takeOut(done: PipelineJob, jobs: PipelineJob[][]) {
  const above = jobs.splice(done.step + 1); // its step takes no more items, so what is above it isn't needed
  await PipelineJob.closeInOrder(above.flat());
  const copies = getAt(jobs, done.step);
  copies.splice(copies.indexOf(done), 1);
  if (!copies.length) jobs.pop(); // it was the last copy: its step goes too
}
```

`map(a)`, `map(b)`, `take(2)` once `take` has its second item, as the tests named below have it:

```text
take is done
  b is told to return, and has returned
  a is told to return, and has returned
  the source is returned
take leaves the matrix, and the reader is told the end
```

- **The order** is decision 31's: from the done step's own end up to the source, each closed before the next is told.
- **Nothing goes on meanwhile:** the loop waits for `takeOut` before it calls a runner again, unless the pipeline is stopped.
- **What it contradicts:** the first item of "Open" (from decision 21), which is done by this.
- **The tests:** "a step that has enough closes what is above it from its own end up to the source" in `tests/runner.test.ts`.

### 37. The source is a generator like the operators', started with them

Decided 2026-12-24. With `take(0)` the source was closed before the operators between it and `take`, since it was closed by hand and not through its job. A generator that was never started runs no `finally` block, so the source's generator now starts with the others and waits at a first `READ` that is given nothing.

```ts
// src/pipeline/lanes.ts
async function* sourceToOperator(
  iterator: AnyIterator,
): IYieldedOperator<unknown> {
  let isOpen = true; // not while it reads: one that ends or fails by itself isn't closed
  try {
    yield { type: "READ" }; // it is given nothing: it waits here for the first read
    for (;;) {
      isOpen = false;
      const next = await iterator.next();
      assertIsIteratorResult(next);
      if (next.done) return;
      isOpen = true;
      yield { type: "WRITE", data: await next.value };
    }
  } finally {
    if (isOpen) await closeSource(iterator); // decision 42
  }
}
```

`a`, `b`, `take(0)`, measured:

```text
b returns
a returns
the source is returned
```

Before, the source was returned first.

- **Nothing is read:** `startJobs` starts every generator, the source's first, and reads the source's first item only if no operator has returned at once and the pipeline isn't stopped.
- **The tests:** "take(0) opens the source, reads nothing and returns it" and "a step that has enough closes what is above it from its own end up to the source" in `tests/runner.test.ts`.

### 38. An operator's own limit is `maxConcurrent`, an integer from 1 to 50

Decided 2026-12-24. An operator that said `copies: 0`, a negative number or `NaN` gave an empty result with no error in "many-per-step" and "unordered". The maintainer: "I think if copies 0 or other defined defined positive integer is passed that is not between (1-50) we should throw when we see the invalid copies number", and on the name: "muuta init palauttaman copies variablen nimi maxCopies", "tai maxConcurrent".

```ts
// src/pipeline/lanes.ts
function getOperatorJobCopiesCount(
  { order, concurrent },
  maxConcurrent = concurrent,
) {
  const most = asCount(maxConcurrent, "An operator's maxConcurrent"); // in every order
  if (order === "one-per-step") return 1;
  return Math.min(most, concurrent);
}
```

```ts
const twice = () => ({ run, maxConcurrent: 0 });
Yielded([1, 2, 3], twice, { concurrent: 3 });
// before: resolved [] at the first read
// now:    RangeError: An operator's maxConcurrent must be an integer from 1 to 50, but got 0
```

- **The same range as the pipeline's `concurrent`**, checked by the same function (`asCount` in `pipeline/options.ts`).
- **In every order,** also where the number isn't used, so an operator that works with one item at a time doesn't start failing with more.
- **What it contradicts:** decision 23's name, `copies`, and decision 28's signature.
- **The tests:** "one that says a maxConcurrent it can't have is a RangeError when Yielded(…) is called" in `tests/runner.test.ts`, 20 of them.

### 39. The operators are called when `Yielded(…)` is called

Decided 2026-12-24. The maintainer, on moving the setup out of `createPipelineGenerator`: "So we get to know of the error in before hand when invalid maxConcurrent is passed?"

```ts
// src/pipeline/createPipeline.ts
assertIsSource(source);
const options = splitYieldedArgs(rest);
const generators = createGeneratorLanes(options); // calls every operator, checks its maxConcurrent and makes its generators, none of them started
const opened = asOpenSource(source);
const generator = createPipelineGenerator(opened, generators, options);
```

```ts
const failing = () => {
  throw new Error("no");
};
const pipeline = Yielded(source, failing);
// before: the first read rejected, and the source was left open
// now:    Yielded(…) throws, and the source is not opened
```

- **Three things are thrown there now:** what an operator throws as it is called, a `maxConcurrent` that is no count, and a function that is no operator.
- **The generators' bodies still start at the first read** (`startJobs`), so nothing an operator does with an item runs before that.
- **What it contradicts:** decision 28, where `init` ran at the first read, and the last sentence of the first item of "Open".
- **The tests:** "an operator that fails before any item is read" in `tests/runner.test.ts`.

### 40. A job tells the pipeline one thing: that a call of its has answered

Decided 2026-12-24, after the maintainer asked to "have a look do we have overlapping logic and if we could get rid of some, jobController, onAnswer, logic in PipelineJob". A job had two ways to the pipeline: it called `onAnswer`, and it held the controller to abort it.

```ts
// src/pipeline/PipelineJob.ts
async #call(answering: Promise<IteratorResult<IYieldedResult<unknown>, void>>) {
  this.result = undefined;
  let thrown: { error: unknown } | undefined;
  try {
    this.result = asYieldedResult(await answering);
    this.#promise = undefined;
  } catch (error) {
    if (!this.#closing) thrown = { error }; // one that fails after it was closed is nobody's error
  }
  this.#onAnswer(this, thrown);
}
```

- **The error is in an object,** so that a falsy one, such as `undefined`, is an error too.
- **`PipelineJob` has no controller and keeps no error.** What a failure means is decided in `createPipelineGenerator` (decision 34).
- **No timeline:** nothing a caller can see changed.

### 41. One more item can reach a copy after another copy has returned

Decided 2026-12-24. A copy returns as its item is taken, and the pipeline hears of it one step later, so in "many-per-step" and "unordered" another copy can be given one more item in between. A fix was shown that gave a step no item while one of its copies went on after a write. The maintainer: "Leave the runner alone and treat this as the limit of running copies side by side".

```ts
// returns once its copies have been given two items between them
const afterTwo = () => {
  let given = 0;
  return {
    run: async function* () {
      while (true) {
        const item = yield { type: "READ" };
        const isSecond = ++given === 2;
        yield { type: "WRITE", data: item };
        if (isSecond) return;
      }
    },
  };
};
await Yielded(numbers, afterTwo).toArray(); // [1, 2]
await Yielded(numbers, afterTwo, { concurrent: 3 }).toArray(); // [1, 2, 3]
```

Measured, with `concurrent: 3` in "many-per-step" and in "unordered". Which runner made each call was not measured, so the rows have no letters:

```text
a copy is given 1
a copy is given 2
that copy's item is taken, and it returns
another copy is given 3      <- the pipeline hasn't heard of the return yet
the pipeline hears of it: the source is returned
```

- **What the fix cost:** 200,000 items took 13 to 16% longer in both orders, and an operator of the caller that waits after a write ran like one item at a time in "unordered" (134 ms against 550 ms).
- **What an operator does about it:** one that must get nothing after it has returned says `maxConcurrent: 1`, as `take`, `takeWhile`, `drop`, `dropLast` and `batch` do. `take(n)` never gives more than `n` items in any order.
- **The same gap is above such an operator:** with `concurrent: 3`, a `map` before `take(2)` ran for items 3 and 4, and the source was read 5 times. That is reading ahead, and those items are dropped.
- **The tests:** "an operator of the caller's own that returns once its copies have been given two items" in `tests/orders.test.ts`.

### 42. What a source's `return()` answers is checked, as natively

Decided 2026-12-24, by comparing with the language. A source whose `return()` answered `undefined`, `null` or another value that is no object was closed with no error.

```ts
Iterator.from(source).take(1).toArray(); // TypeError
for (const item of source) break; // TypeError
await Yielded(source, Yielded.take(1)).toArray();
// before: resolved [1]
// now:    TypeError: Iterator result undefined is not an object
```

- **The same check as on `next()`** (decision of `4748967`), in one function, `closeSource` in `src/pipeline/source.ts`: `if (iterator.return) assertIsIteratorResult(await iterator.return());`. A source with no `return()` is left as it is.
- **Both places that close a source call it:** the `finally` block of `sourceToOperator` (decision 37), and `createPipeline`'s own close of a pipeline that was never read, which has no `finally` block to run. The second one didn't check the answer at first, and was found while this document was brought up to date.
- **After a failure the first error stays,** as natively: the source's close is waited for, and what it throws or answers is dropped (decision 45).
- **The tests:** "a source whose return() answers something that is no object is a TypeError, as natively" in `tests/runner.test.ts`, 17 of them, four for a pipeline that was never read.

### 43. In `minBy` and `maxBy` a score that is `NaN` is a `TypeError`

Decided 2026-12-24. Nothing is smaller or larger than `NaN`, so the result depended on where the item with that score was. The maintainer: "NaN is a TypeError". This is about a resolver, not about `concurrent`, and is here because it was found with the others.

```ts
const score = { unknown: NaN, low: 1, high: 2 };
await Yielded(["unknown", "low", "high"]).minBy((word) => score[word]);
// before: "unknown", and with "unknown" anywhere else "low"
// now:    TypeError: minBy(selector): selector gave NaN for the item at index 0
```

- **Whether or not a default value was given:** the default is for an empty pipeline.
- **The resolver throws at that item,** which closes the source, and nothing after it is read.
- **`+0` and `-0` are equal,** as `<` and `>` have them, so the first of them is given, as of any equal scores. The maintainer asked whether `-0` should be made `+0`: the resolver gives the item, not the score, so the sign of a zero never reaches the caller.
- **The tests:** "minBy and maxBy with a score that is NaN reject with a TypeError" and "minBy and maxBy with the scores +0 and -0" in `tests/resolvers.test.ts`.

### 44. Where the files are, and what the runners are called

Decided 2026-12-24. The maintainer: "Maybe we should rename create<\*>Runner's to run<\*>", "move everything about createJobLanes to it's own fle", "maybe a better name for the creteJobLanes file would be lanes?", "I wonder is the PipelineJob file in the right place?", and "I think RunnerStep type name might be a bit misleading".

```text
src/pipeline/
  createPipeline.ts           checks the arguments, calls the operators, opens the source
  createPipelineGenerator.ts  the loop: stops, takes out, calls a runner, waits
  lanes.ts                    createGeneratorLanes, createJobLanes, sourceToOperator
  PipelineJob.ts              one generator with what it said last
  result.ts                   what a generator can have said
  options.ts, source.ts
src/runners/
  runOneAtATime.ts, runOnePerStep.ts, runManyPerStep.ts, runUnordered.ts
  runnerUtils.ts              findJob, findMove, moveItem, RunnerOutcome
```

- **`PipelineJob` is made in `pipeline/lanes.ts` and answers to the pipeline;** the runners only read and call it.
- **`step` means one thing:** a job's place in the matrix (`index` before). What a runner did is a `RunnerOutcome` (`RunnerStep` before).
- **What it contradicts:** the names of decisions 18 to 24 and 33 (`startOnePerStep`, `createOnePerStepRunner` and so on), and the folders of decision 27.

### 45. After a failure everything has closed before the error comes, as with `for await`; only the caller's abort stops at once

Decided 2026-12-24. A source in nested `try` blocks was compared with native `for await`, and one thing differed: after a callback had thrown, native waited for the source's `finally` blocks and then threw, where the pipeline rejected first and the blocks ran afterwards. The maintainer: "We let's implement this similarly then. I guess we can remove some code that we made since we wanted to make this difference when I didnt know it was a difference", "Just make a lot of different for await scenarios we cover the differences so that we dont have any differences", and, asked which of two fixes, "What ever is closer to native". They also asked that an abort still stops at once, and that `Yielded(src, map, filter)` works as `map(src)` and `filter(mapped)` written as generators and read in a `while` loop.

```ts
// src/pipeline/createPipelineGenerator.ts
stopped.addEventListener("abort", () => {
  aborted.reject(stopped.reason.error); // whatever the loop waits for ends
  wake();
});
const callerAborted = Promise.withResolvers<void>();
const onAbort = () => {
  jobController.abort({ error: signal.reason });
  everyJob.forEach(PipelineJob.closeAtOnce); // every generator is told to return, and nothing waits for it
  callerAborted.resolve(); // nothing waits for a close after the caller's abort
};
```

```ts
} catch (error) {
  jobController.abort({ error }); // what is thrown in here stops the pipeline too
  const closing = PipelineJob.closeInOrder(everyJob).catch(ignoreError); // as natively: what is open has closed before the error comes, and a close that fails too is dropped
  await Promise.race([callerAborted.promise, closing]); // the caller's abort waits for nothing, also when it comes during this wait
  throw error;
}
```

The timeline of decision 34 again: `map(fetch)` with `concurrent: 3`, where `fetch(2)` throws after 20 ms and the others take 60 ms. Measured on a real clock, rounded to 10 ms:

```text
  0 ms  A  fetch(1) starts
  0 ms  B  fetch(2) starts
  0 ms  C  fetch(3) starts
 20 ms  B  fetch(2) throws
 60 ms  A  fetch(1) ends, and nobody takes its answer
 60 ms  C  fetch(3) ends, and nobody takes its answer
 60 ms     the source is returned
 60 ms     toArray() rejects with fetch(2)'s error
```

- **After a failure, as `for await`.** Every generator is closed from the reader's end up to the source, each closed before the next is told to (decision 31), and the first error comes once they have closed. What a close throws then is dropped, as natively.
- **It waits for what is running.** With a `concurrent` above 1 the error waits for the other callbacks in work and for a read of the source that is out: 300 ms into a read, the error comes when the read answers, and a read that never answers holds the error for good. Natively `return()` on an async generator in the middle of its `next()` waits the same way. The caller's way out is the `signal`.
- **The caller's abort stops at once,** as in decision 34: every generator is told to return and nothing is waited for, also when the abort comes during the wait after a failure. The first error stays the reader's.
- **No code went away.** Telling them all to return at once is still what an abort does; it moved from the controller's listener to `onAbort`, and the `catch` got two lines.
- **What was compared, one item at a time.** 60 scenarios of `for await` over a source (12 sources, 5 things done with them), and 60 of `map, filter` and `flatMap, map` written as async generators that read each other and read by hand in a `while` loop (3 sources, 10 chains, `finally` blocks of 0 and 5 ms). In all 120 the pipeline gives the same answer, calls the same callbacks, and closes the same things in the same order before it answers.
- **What stays different with a `concurrent` above 1.** The source is read ahead, so a source that throws can give its error where one item at a time gives a callback's error, or enough items: 9 of the 60 chain scenarios, all with a source that throws in place of its third item. Native has nothing to compare this with.
- **What stays different in an own operator.** Its `finally` block runs before what is above it is closed, where a generator that reads its source in a loop of its own runs its `finally` after its source has closed: an operator doesn't hold its source, the pipeline does. The library's operators have no code there, so only an own operator shows it. It is in "Open".
- **What it contradicts:** decision 34's "Nothing is waited for after it" for a failure, and its timeline, where the error came at 20 ms. The tests "an error tells them all, and waits for none of them" are now "an error tells them all, and comes once each has returned, as natively".
- **The tests:** in `tests/runner.test.ts`, "an async generator source has run its finally blocks before the pipeline answers, as natively" (beside `for await` and a `while` loop written by hand), "after a callback has thrown, flatMap's inner iterator has closed before the source is told to return, as natively", "an error tells them all, and comes once each has returned, as natively" and "the caller's abort ends the wait for them at once, also after an error"; in `tests/orders.test.ts`, "a callback that throws while an earlier item is in a later callback".

### 46. One block closes the pipeline, and three checks come where the language has them

Fixes under earlier decisions, and one rule the maintainer decided on the way, about an abort while the pipeline is closing. On 2026-12-24 the maintainer asked for a bug hunt ("Näe seuraavaksi vaivaa siihen että koitat löytää lisää bugeja"). 1,550 random pipelines, each in five settings, were checked for a pipeline that hangs, more callbacks at once than `concurrent`, a callback that starts after the answer, a source read twice at once, read after its end, returned twice or left open, and an unhandled rejection: none was found. Probes written by hand found four things, each a place where decision 42 or 45 or the native behaviour was not followed.

```ts
// src/pipeline/createPipelineGenerator.ts
} catch (error) {
  jobController.abort({ error }); // what is thrown in here stops the pipeline too
  throw error;
} finally {
  const closing = PipelineJob.closeInOrder(everyJob).finally(() =>
    signal.removeEventListener("abort", onAbort),
  ); // as natively, what is open has closed before the pipeline answers, however it ends
  const closed = stopped.aborted ? closing.catch(ignoreError) : closing; // once the pipeline is stopped its first error stays, and a close that fails too is dropped
  if (!signal.aborted) await Promise.race([callerAborted.promise, closed]); // an abort that comes during this wait rejects it. After an earlier abort nothing is waited for
}
```

- **A reader that leaves while it holds an item closes everything, after a failure too.** Decision 45 moved "tell every generator to return" from the controller's listener to the caller's `onAbort`, and the `finally` block closed nothing once the pipeline was stopped. A reader that leaves returns the pipeline's generator at its `yield`, where only the `finally` block runs. So a failure that came while the reader held an item left the source open, in "many-per-step" and "unordered", where a callback runs while the reader has an item:

  ```text
  the source is 1, 2, 3 and so on, `map` takes 5 ms and throws at item 2, `concurrent: 3`
   0 ms  A  map(1) starts, and answers at once
   0 ms  B  map(2) starts
   0 ms     the reader gets 1, and holds it for 20 ms
   5 ms  B  map(2) throws: the pipeline is stopped
  20 ms     the reader leaves its loop: return()
  before    the pipeline answers, and the source is still open
  now       every generator is closed, the source last, and then the pipeline answers
  ```

  The closing of decision 45's `catch` and of the `finally` block are one block now, so a pipeline closes the same way however it ends.

- **`flatMap`'s inner iterator is closed as a source is** (decision 42, for its second caller). Its `return()` that answers something that is no object is a `TypeError`, as with `Iterator.from(…).flatMap(…)`; `undefined` was taken as an answer before. Opening and closing an iterator are `openIterator` and `closeIterator` in `src/utils/iterable.ts`, for the source and for what `flatMap`'s mapper returns.
- **`toSorted` and `toSortedIncrementally` check their comparator before anything is read**, as `Array.prototype.toSorted` does before it sorts. `toSorted(5)` read the whole source and then rejected, and `Yielded([1]).toSortedIncrementally(5)` gave `[1]`. Both reject with a `TypeError` now, and the source is never read.
- **The caller's abort rejects at once while the pipeline is closing too.** `first()` over a source whose `return()` never answers has its item and waits for the source to close, with no end; an abort ended that wait only after a failure (decision 45). The maintainer, 2026-12-24: "Jos abortti tapahtuu sillä aikaa kun PipelineJobs returnit ovat kesken, tulee meidän pitää heittää abort virhe heti eikä jäädä odottamaan returneja. Tapauksessa jossa jo kaikki on jo returnannut signaalilla ei ole enää tule välittä, ja signaalin abort kuuntelija täytyy tällöin olla jo poistettu joten me emme edes tiedä tästä." So `callerAborted` rejects, with what stopped the pipeline, and the wait in the `finally` block rejects with it:

  ```ts
  const callerAborted = Promise.withResolvers<never>();
  callerAborted.promise.catch(ignoreError); // nobody may be waiting for it
  const onAbort = () => {
    jobController.abort({ error: signal.reason });
    everyJob.forEach(PipelineJob.closeAtOnce);
    callerAborted.reject(stopped.reason.error); // the pipeline's first error if it had failed already (decision 45), else the signal's reason
  };
  ```

  ```text
  the source gives 1, 2 and so on, and its return() never answers
   0 ms     first() reads item 1, and leaves its loop: return()
   0 ms     the source is told to return, and the pipeline waits for it
  10 ms     the caller aborts
  before    first() never answers
  now       first() rejects with the signal's reason, at 10 ms
  ```

  An abort that comes once everything has closed changes nothing: the listener is removed when the last close has answered, so the pipeline never hears of it, and a resolver that has given its item has given it. A reader that aborts while it holds an item and then leaves its loop leaves without an error (the maintainer, 2026-12-24: "Riippuu siitä miten natiivi tapaus toimisi"). Measured on Node.js 24 with five native iterators that take a signal: an async generator that checks its signal, `setInterval` of `timers/promises`, `events.on`, `Readable.from(items, { signal })` and `Readable.from(items).map(fn, { signal })`. In each the loop is left without an error, and reading on is what throws. So the wait in the `finally` block is only for a pipeline whose caller hasn't aborted by then: `if (!signal.aborted) await Promise.race([callerAborted.promise, closed])`. After an earlier abort nothing is waited for, as in decision 34.

- **Names and places**, which change decisions 27 and 44 where they name them:

  | Before                                                   | Now                                                                                                                               |
  | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
  | `asOpenSource` and `closeSource` in `pipeline/source.ts` | `openIterator` and `closeIterator` in `utils/iterable.ts`                                                                         |
  | `AnyIterator` in `pipeline/source.ts`                    | in `utils/iterable.ts`                                                                                                            |
  | `asCount(count, name)` in `pipeline/options.ts`          | `asConcurrentCount`, as decision 27 named it                                                                                      |
  | `getOperatorJobCopiesCount` in `pipeline/lanes.ts`       | `countCopies`                                                                                                                     |
  | `doneResult` in `utils/iterable.ts`                      | gone: `flatMap` writes the result out                                                                                             |
  | the top step told the end in each of three runners       | `tellTopTheEnd` in `runners/runnerUtils.ts`                                                                                       |
  | `src/CLAUDE.md` with every rule of the runner            | one `CLAUDE.md` in each of `pipeline/`, `runners/`, `operators/` and `resolvers/`, and `src/CLAUDE.md` with what holds everywhere |

  `asCount(method, count)` of `operators/utils.ts` keeps its name: it reads a count as `Iterator.prototype.take` does, where `asConcurrentCount` takes an integer from 1 to 50.

- **What it contradicts:** the `catch` of decision 45, whose two closing lines are in the `finally` block; and decision 27's "`doneResult` to `flatMap.ts`".
- **What was found and left as it is:** an unknown key in the options, such as `{ concurent: 3 }`, and a third entry in `concurrent`'s array are ignored without an error (the maintainer, 2026-12-24: "on ok"); a resolver that is given a wrong argument rejects, where a native helper throws at the call; an own operator that writes without reading writes once for each copy, unless it says `maxConcurrent: 1`; and an own operator whose `finally` block yields for ever is returned again and again, where the language returns a generator once.
- **The tests:** in `tests/runner.test.ts`, "a callback that fails while the reader holds an item, and the reader then leaves: the source is closed", "flatMap's inner iterator whose return() answers something that is no object is a TypeError, as natively" and "an abort while the pipeline is closing rejects with the signal's reason at once, though the source never finishes closing" and "an abort after the pipeline has closed changes nothing: the resolver has given its item", each for the four settings; in `tests/signal.test.ts`, "a reader that leaves after an abort leaves without an error, as natively, and the source is closed", beside two native iterators; in `tests/resolvers.test.ts`, "toSorted and toSortedIncrementally check their comparator before anything is read, as Array.prototype.toSorted does".

### 47. A pipeline is read once: a second read is a `TypeError`

Decided 2026-12-25. A pipeline that was read gave nothing the second time, as a native iterator does: `[]`, `undefined`, `false`. The maintainer, 2026-12-24: "pitäisikö meidän sitten mieluummin heittää virhe jos putkea koitetaan lukea uudelleen?" and "Voisiko tämän esim hoitaa niin että täällä heitetään virhe jos tätä kutsutaan kahdesti?: `[Symbol.asyncIterator]: () => pipeline`". Three ways were tried on 2026-12-25:

1. **Throw at the second call of `[Symbol.asyncIterator]()`.** It broke a reader that takes the iterator by hand and loops over it, since `for await` asks for it again.
2. **Throw once a `next()` has come after the iterator was taken** (the maintainer: "So if [Symbol.asyncIterator]: () => pipeline, is called and next is called after that calling [Symbol.asyncIterator]: () => pipeline, again would throw?"), with two flags, `isTaken` and `isRead`, in `toPipeline`. Moved into `createPipeline` ("Would it maybe be less complex if we would move this to createPipeline?"), where `toPipeline` went away.
3. **Throw once anything was read or returned**, with the flag `createPipeline` had already, `isUnread` ("Try one flag"). This is what is built:

```ts
// src/pipeline/createPipeline.ts
let isUnread = true; // nothing was asked of the generator yet: no read and no return
const close = async () => {
  const closeHere = isUnread; // a generator that was never read has no `finally` block to run
  isUnread = false;
  …
};
const pipeline = {
  next: async () => {
    if (signal.aborted) { … }
    isUnread = false;
    return generator.next();
  },
  return: close,
  [Symbol.asyncIterator]: () => {
    if (isUnread) return pipeline;
    throw new TypeError("Yielded: the pipeline was already read. …");
  },
```

```ts
} catch (error) {
  if (isUnread) await close().catch(ignoreError); // a pipeline that was read is its reader's to close
  throw error;
}
```

Measured over `Yielded([1, 2, 3, 4, 5, 6], Yielded.map(double))`:

|                                                              | Before                | Two flags                                  | One flag, as built |
| ------------------------------------------------------------ | --------------------- | ------------------------------------------ | ------------------ |
| `toArray()` twice: the second                                | `[]`                  | `TypeError`                                | `TypeError`        |
| `find`, then `toArray()`                                     | `[]`                  | `TypeError`                                | `TypeError`        |
| `for await` twice: the second loop                           | nothing               | `TypeError`                                | `TypeError`        |
| two `forEach` at once                                        | 2, 6, 10 and 4, 8, 12 | the first gets all six, the second rejects | the same           |
| `toArray()` and `first()` at once                            | `[2, 6]` and `4`      | all six, and `first()` rejects             | the same           |
| the iterator by hand, then `for await` over it               | all six               | all six                                    | all six            |
| the iterator by hand, one `next()`, then `for await` over it | the last five         | `TypeError`                                | `TypeError`        |
| `pipeline.next()`, then `toArray()` for the rest             | the last five         | the last five                              | `TypeError`        |
| a resolver after `find(5)` refused its argument              | nothing               | nothing                                    | `TypeError`        |
| a resolver after the caller's own `return()`                 | nothing               | nothing                                    | `TypeError`        |
| `next()` and `return()` after the end, `await using`         | done                  | done                                       | done               |

- **Every reader asks for the iterator once**: a resolver's `for await`, a caller's own loop, `Array.fromAsync`, and `Yielded(pipeline)`, which opens its source when it is called. So the one place refuses them all, and a pipeline that was read can't be the source of another one: `Yielded(…)` throws.
- **Two readers at once** shared the items before, one call at a time in the order they were made, and a resolver that stopped early closed the pipeline under the other, which gave a short result without an error. The second one rejects now. It can, because a resolver reads in the same turn it is called in, so the first has read before the second asks.
- **The pipeline stays its own iterator** (`pipeline[Symbol.asyncIterator]() === pipeline`), as native iterators are, and asking for it more than once before anything is read is fine. A reader object of its own would have had no failing case, and would have given that up.
- **What it costs.** A pipeline that is read by hand is read by hand to its end: after a `pipeline.next()`, a resolver or a `for await` for the rest rejects, where the two-flag rule let it through. A helper that takes any async iterable, reads its first item and gives the rest on with `yield*` is refused by both rules.
- **What it contradicts:** native parity. `Iterator.from(…)` and its helpers, and an async generator, give nothing the second time, without an error; compared on 2026-12-24 in five cases (a second `forEach`, `toArray()`, `reduce`, `some` and `next()` after the end), which the pipeline matched until now. `next()` and `return()` still match. It changes two tests: "a callback that throws, over a sync source", whose second `toArray()` expected `[]`, and "a pipeline adds one listener, and removes it when it ends", which read two items by hand and the rest with `toArray()`.
- **The tests:** "a pipeline is read once" in `tests/runner.test.ts`.

## Open

- **Done by decisions 34, 36 and 39.** From decision 21: `createOnePerStepRunner` and `createUnorderedRunner` (`startOnePerStep` and `startUnordered` then) haven't got `give()` or the rule that a copy that is done ends its step, so in "one-per-step" and "unordered" the runners still end while the reader holds an item. An `init` that throws now does so at the first read, and the source stays open then: no operator of the library throws there any more.
- From decision 20: the slow reader, which the loop of decision 20 serves slower than the one of decision 18.
- `createPipeline` starts the operators' generators and the source itself, before anything about order, `concurrent` or runners, and the arrays the runners work on are defined there. Asked for by the maintainer on 2026-12-19. **Built:** `begin` in `src/runner/pipeline.ts` starts one generator of each operator (`startGenerators`), reads the source's first item, and only then creates the crew for the order.
- "We have a lot of different objects that have callbacks and internal logic and methods but the design should be functional" (the maintainer, 2026-12-19). **Built:** the crew, the line and the pool as objects are gone. `src/runner/state.ts` has the data (`IPipeline`, `ILine`, `IStation`), and `src/runner/pipeline.ts` and `src/runner/line.ts` are functions over it, run by one loop. An ordered pipeline is one line with `concurrent` runners, and an `"unordered"` one up to `concurrent` lines of one runner each: the same code with two numbers. The times of every trace are unchanged.
- A pipeline of its own for `"one-per-step"`, asked for by the maintainer on 2026-12-20: "create a completely separate start pipeline for one-per-step and see how much simple if can be". Three prototypes so far. The first (`src/runner/onePerStep.ts` of `6c6e5d2`, 308 lines of code) kept the source apart from the steps, and the maintainer found its `takeTurns` "way too complex for one per step what it needs to be". The second (`src/runner/oneAtATime.ts` of `e62ff5a`, 160 lines) ran a count of 1 only, with one runner that walks the generators, and started them the way the maintainer wrote it: "const generators = initOperators.map(init => init()); const work = await Promise.all(generators.map(generator => generator.next()))". The maintainer then sketched a shape of their own (`src/runner/runner-prototype.ts`, not committed): one array of work, the source as one of them, each with its last result and its call in flight. **Built as a prototype in that shape:** `src/runner/onePerStep.ts`, 288 lines of code, which every `"one-per-step"` pipeline runs through, a count of 1 included; `oneAtATime.ts` is removed. `steps` has the source first and then each operator's generator, and a step has what it said last (`READ`, `WRITE` or done). `goOn` is all the loop does: move items between steps, the furthest down first, give the reader the last step's item, and read the source when its item has a place. It is data with functions over it, not a class, and the source is read by `readSource`, not through a generator around it: a generator would close a source that failed and couldn't close one in the middle of a read (measured). It keeps the `changed` deferred instead of a `Promise.race` over the calls: a read and an abort have to wake the loop too, and a race adds a reaction to a call that never answers on every pass. Every test passes, with the two that `spawn` changed in `e62ff5a` (an operator before a `take(0)` is started too, and the generators start first to last), and an assembly line of three slow steps gives its items at the same times as the shared path with a count of 1, 2 and 3. The shared path is unchanged and runs the other two orders. **Replaced on 2026-12-21** by the maintainer's own `runner-prototype.ts` (decision 18), which also runs `"unordered"`; `onePerStep.ts` is deleted. **Not decided:** how it extends to `"many-per-step"`.
- From decision 45: an own operator's `finally` block runs before what is above it is closed, where a generator that reads its source in a loop of its own runs it after. To decide whether an operator's close should wait for what is above it.
- From decision 33: with a `concurrent` above 1, `flatMap` reads its inner iterator one item ahead, as the source is read ahead there. To decide whether that is as meant.
- A pipeline that is never read and never returned leaves its source open: an iterable's iterator is made when `Yielded` is called (decision 16), and nothing closes it.
- With a `concurrent` above 1, a source whose `return()` fails drops items that were on their way: a step that has enough goes on as soon as its item is taken, so the close's error comes before those items are given.
- Many steps are slow, and it grows with the square of the steps, since each time round the loop looks through every job. Measured on 2026-12-24 over 50 items, best of three: 100 `map` steps take 25 ms one at a time and 46 ms in "many-per-step" with `concurrent: 4`; 300 steps 202 ms and 396 ms; 1,000 steps 2.4 s and 4.1 s. The maintainer set the runner's own speed aside ("The time an item takes in the runner itself doesn't matter"); this says how far that goes.
- What decision 14 took away (above) is to be looked at again: "let's try get back to them and see deeper what we want to do since we might have other changes".

## Before decision 14: a composed operator with a count of its own

What follows is the record of decisions 6, 11 and 12: the question, the maintainer's traces, the rules read from them and the examples. None of it is how the code runs now.

### What `concurrent` limits in an ordered pipeline around a composed operator

```ts
Yielded(
  [1, 2, 3, 4, 5, 6],
  Yielded.filter(check),
  Yielded.compose(Yielded.map(fetch), { concurrent: 4 }),
  Yielded.map(save),
  { concurrent: 2 },
);
```

|                               | A: the compose has its own budget | B: everything shares the 2 |
| ----------------------------- | --------------------------------- | -------------------------- |
| What the 2 limits             | `check` and `save` calls together | every item in the pipeline |
| `fetch` calls at once         | up to 4                           | up to 2                    |
| Items in the pipeline at once | up to 6                           | up to 2                    |

![Reading A is done in 160 ms with 4 fetches at once, reading B in 300 ms with 2](concurrency/reading-a-b.svg)

Not decided in so many words then. Decision 6 and the traces below all have more fetches at once than the pipeline's `concurrent`, which is reading A. Decision 14 leaves one count, which gives the times of reading B.

### The traces: runners in an ordered pipeline

The maintainer's traces of 2026-12-18 for the code above, with `concurrent` 2, 3 and 4 for the pipeline. `check` and `save` take 20 ms and `fetch` 60.

`concurrent: 2`, 6 items:

```text
Check 1 | A
Check 2 | B <-- Last 2 at same time
Fetch 1 | A (composes A) // Yields A keep waiting since it's first callee of composed
Fetch 2 | B (composes B) <-- Last 2 at the same time
Check 3 | B
Fetch 3 | B (composes C)
Check 4 | B
Fetch 4 | B (composes D) // Yielded B keep waiting since composed is full and it's last to fill it
// Wait for 1 and 2 are released. Then first to fill composed is released
Save 1 | A
// 3 is released
Save 2 | A
// 4 is released
Save 3 | B
Save 4 | A <-- last 2 at the same time
Check 5 | A
Check 6 | B <-- Last 2 at same time
Fetch 5 | A
Fetch 6 | B <-- Last 2 at same time
// Both wait ...
Save 5 | A
Save 6 | B <-- Last 2 at same time
```

`concurrent: 3`, 6 items:

```text
0ms
Check 1 | A
Check 2 | B
Check 3 | C <-- last 3 at the same time

20ms
Fetch 1 | a // A starts waiting
Fetch 2 | b
Fetch 3 | c
Check 4 | B
Check 5 | C <-- last 5 at the same time

40ms
Fetch 4 | d

80ms
Save 1 | A (A exit makes room for C)
Fetch 5 | C (C release B to save)
Save 2 | B <-- last 3 at the same time
<-- Fetch 3 ready and waiting -->

100ms
// 4 fetch done
Save 3 | A
Save 4 | B

120ms
Check 6 | A
<-- B idle-->

140ms
Fetch 6 | A // C released
Save 5 | B
<-- B idle-->

160ms
<-- B and C idle -->

180ms
<-- B and C idle -->

200ms
Save 6 | C
<-- A and B idle -->

220ms
DONE
```

`concurrent: 4`, 9 items:

```text
Check 1 | A
Check 2 | B
Check 3 | C
Check 4 | D
20ms

Fetch 1 | a
Fetch 2 | b
Fetch 3 | c
Fetch 4 | d
Check 5 | B
Check 6 | C
Check 7 | D
40ms

Save 1 | A
Save 2 | B
Save 3 | C
Fetch 5 | a
Fetch 6 | b
Fetch 7 | c
80ms

Save 4 | A
Check 8 | B
Check 9 | C
100ms

Fetch 8 | d
120ms

Save 5 | A
Save 6 | B
Save 7 | D
Fetch 9 | a
140ms

Save 8 | D
180ms

Save 9 | ?A / C?
200ms
```

> I might have been a bit inconsistent who does what work but it should be always predictable who picks next work

> if it's hard to determine "who/which runner" should be working , it's secondary

#### The rules that give the traces

A script applies these rules, and checks that every call of the three traces starts when the trace says.

1. The pipeline has as many runners as its `concurrent`. A runner makes one of the pipeline's own calls at a time, so those never exceed it.
2. The composed operator has runners of its own, `a` to `d`, which the pipeline's runners share.
3. The runners that are free stand in a queue: the one that has been free longest takes the next work. It takes an item that is ready before it starts a new `check`.
4. The composed operator holds up to 4 items, and an item counts until a runner takes it out ("A exit makes room for C"). An item that was checked while it is full waits for room.
5. While the composed operator holds an item, it is one of the pipeline's works: one runner stays with it, so at most `concurrent - 1` own calls go on. The one that stays is the idle runner that would leave no other idle runner behind: it doesn't start, though it is first in the queue.
6. No `check` starts while an item waits for room. Whether one starts while the composed operator is full, the traces disagree (below): by **6a** it does, by **6b** it doesn't.

Rules 3 and 5 say who makes a call, in the maintainer's words of 2026-12-18:

> Maybe the basic rule could be that the 'idle' worker that has been 'idled' first, will the the one starting work next when there is new work that can be done. Unless it's the only one stuck in compose.

> Note the work handover can only be assigned to idle workers from src or from after compose

So work comes from two places, the source (a `check`) and the composed operator's end (a `save`), and only an idle runner takes it. Giving a checked item to the composed operator is no runner's work (rule 4).

The maintainer also thought of a release: "In compose if an other tries to add work to it it releases the runner stuck in compose", and called it "not important". It isn't applied. In the trace for `concurrent: 2` `B` gives items 3 and 4 while `A` keeps waiting, so there a runner that adds work doesn't release the one that stays.

Rule 5 is in place of two earlier rules, "the first to give it an item waits" and "the one whose item fills it waits". Those can't give the trace for `concurrent: 4`: at 80 ms the items of `B`, `C` and `D` each fill the composed operator again, and `B` and `C` go on to `save` while `D` stays. With `concurrent: 3` the same happens to `C` at 80 ms, and `C` stays. What the two have in common is that one runner stays, and item 3 or item 4 waits for 20 ms although that runner is free. The maintainer said it of decision 6: "composed is then considered 1 work".

#### Where the traces disagree

- **A `check` while the composed operator is full.**
  - With `concurrent: 2`, at 60 ms it holds 4 items and `B` is free. `B` doesn't check item 5: "Yielded B keep waiting since composed is full and it's last to fill it". Item 5 is checked at 140 ms.
  - With `concurrent: 4`, at 20 ms it holds 4 items, and `B`, `C` and `D` check items 5 to 7. `D` is the last to fill it.
  - Assumed: each trace as it is written, so 6b gives the first and 6a the last, and every example below has both. With `concurrent: 3` it is never full when a runner is free, so both give that trace.
- **The times of the trace for `concurrent: 4`.** "20ms" and "40ms" stand under the calls that start at 0 and 20 ms, and the later times under the calls that start then: `save` 1 can't start before 80 ms, when its `fetch` ends. Assumed: the blocks start at 0, 20, 80, 100, 120, 140, 180 and 200 ms, and the last `save` ends at 220.
- **Who makes a call**, which comes second. The letters of a timeline follow rules 3 and 5, and differ from the traces here:
  - In every trace `A` stays from 20 to 80 ms ("it's first callee of composed"). By rule 3 the runners that become idle together go in the order of their letters, so the last of them stays.
  - By rule 3 the work goes round the runners, where a trace keeps one of them waiting. With `concurrent: 2` `A` and `B` check and save in turn. The trace has `B` check items 3 and 4 and `A` save items 1 and 2.
  - `concurrent: 3`: `A` saves item 5 and `B` item 6. The trace has `B` and `C`, with "Save 5 | B" and "B idle" both at 140 ms, and the maintainer said afterwards: "I would have expect C t do the Save 5 and B to do Save 6".
  - "Fetch 5 | C" and "Fetch 6 | A" name the runner that gave the item, where the other lines name the composed operator's runner.

#### What the rules contradict

- **Rule 5 contradicts decision 6.** With one runner, the one that stays is the only one. It would make no call of its own while a user is fetched, so the composed operator would never have 2 at once, and the four items of decision 6 would take 400 ms where they take 240. Decision 6 has the composed operator as one work when it is full ("If there is already to 2 fetchUsers ongoing"). The traces have it as one whenever it holds an item: in the trace for `concurrent: 3` it holds 3 of 4 at 20 ms, and `A` stays.
- **Rule 5 costs time** wherever the pipeline's `concurrent` is below the composed operator's: see "Nobody stays" in the table below. A runner is free while an item is ready for it to save.
- **Rule 4 may contradict what was said for decision 6**: "there can be multiple composed resolved so the 'active composed WRITE's' awailable might exceed concurrent number". If only the calls that are going on count, item 5 has room at 40 ms in the trace for `concurrent: 3`, where the trace has it wait until 80.
- **Rules 1 and 2 were not how an ordered pipeline was built** until decision 11. It had no runners. Each operator had copies, one for each item it holds, and its `concurrent` limited items, not calls. Only `"unordered"` had runners, and there each has its own copy of the composed operator (decision 5), where the runners here share one.

Limiting items was also behind two things an ordered pipeline did before decision 11:

- **One call more than `concurrent`.** An item in the composed operator wasn't counted, so when it came out while 2 were checked, `save` started as the third. Here `check` and `save` take 40 ms and `fetch` 30. Since decision 11 `save` 1 waits for a runner: both timelines are the same now, apart from who stays.

  ![With runners, save 1 waits while check 3 and check 4 go on](concurrency/over-the-count.svg)

- **Fewer calls than `concurrent`, when calls end in the same turn.** If the two `fetch` calls that end at 80 ms ended in one turn, as two `Promise`s settled by the same event do, `save` ran one at a time in "`concurrent: 2`" and "`concurrent: 4`, and 9 items" below. Why wasn't found before the rebuild.

Neither happens with runners: a call needs a runner, and there are as many as `concurrent`.

### The examples

Each has three timelines: rules 1 to 6 with 6a, the same with 6b, and the code as it is. The first two are drawn by a script that applies the rules. The third is measured: the real `Yielded` on a clock, with calls of one moment ending one after another, as real timers end them. "Nobody stays" is rules 1 to 4 and 6 without rule 5, with 6a and with 6b; it has no timeline. A time in bold is a trace.

**Since decision 11 the code follows 6a.** With calls of one moment ending together it takes the times of the "Rule 6a" column in all five, call by call in the traces (`tests/traces.test.ts`). The last column is with them ending one after another: the two examples with `concurrent: 3` are quicker there, because item 6 is checked at 40 ms (decision 11, "Calls that end at the same moment").

Before the rebuild the code took what "Nobody stays" takes with 6a: 160, 160, 350, 260 and 220 ms.

| Example                          | Rule 6a    | Rule 6b    | Nobody stays (6a / 6b) | The code, real timers |
| -------------------------------- | ---------- | ---------- | ---------------------- | --------------------- |
| `concurrent: 2`                  | 260 ms     | **240 ms** | 160 / 220 ms           | 260 ms                |
| `concurrent: 3`                  | **220 ms** | **220 ms** | 160 / 160 ms           | 160 ms                |
| `concurrent: 2`, and a slow save | 610 ms     | 520 ms     | 350 / 430 ms           | 610 ms                |
| `concurrent: 3`, and a slow save | 430 ms     | 430 ms     | 260 / 260 ms           | 350 ms                |
| `concurrent: 4`, and 9 items     | **220 ms** | 300 ms     | 220 / 300 ms           | 220 ms                |

#### `concurrent: 2`

```ts
Yielded(
  [1, 2, 3, 4, 5, 6],
  Yielded.filter(check), // 20 ms
  Yielded.compose(Yielded.map(fetch), { concurrent: 4 }), // 60 ms
  Yielded.map(save), // 20 ms
  { concurrent: 2 },
);
```

![concurrent 2: rule 6a, rule 6b, and today's code](concurrency/concurrent-2.svg)

The second timeline is the trace. One runner stays from 20 to 120 ms, so `save` runs one at a time, and items 2 and 3 each wait 20 ms. By 6a item 5 is checked at 60 ms. It is fetched from 80 ms, so the composed operator isn't empty until 140, `save` runs one at a time for longer, and it ends 20 ms later. The code does what 6a does: at 140 ms item 5 is the last one inside, so nobody stays for it and it is saved beside item 4.

#### `concurrent: 3`

The same with `{ concurrent: 3 }`.

![concurrent 3: rule 6a, rule 6b, and today's code](concurrency/concurrent-3.svg)

Both simulated timelines are the trace. One runner stays from 20 ms on. Item 5 waits for room from 40 to 80 ms, item 3 waits from 80 to 100 with a runner free, and item 6 is checked only at 120. The measured one checks item 6 at 40 ms, because the check of item 4 ends a turn before the check of item 5: nothing waits for room yet, and two runners are idle.

#### `concurrent: 2`, and a slow save

`save` takes 90 ms, 1.5 times a `fetch`, with `{ concurrent: 2 }`.

![concurrent 2 with a slow save: rule 6a, rule 6b, and today's code](concurrency/concurrent-2-slow-save.svg)

By rule 5 `save` runs one at a time while the composed operator holds an item: until 350 ms by 6b, when items 3 and 4 are saved together, and by 6a too, where item 5 is inside from 80 ms on. With nobody staying it takes 350 or 430 ms.

#### `concurrent: 3`, and a slow save

`save` takes 90 ms, with `{ concurrent: 3 }`.

![concurrent 3 with a slow save: rule 6a, rule 6b, and today's code](concurrency/concurrent-3-slow-save.svg)

Two `save` calls run at once until 170 ms, where `concurrent` is 3, and item 6 is checked only at 260 ms. With nobody staying it takes 260 ms.

#### `concurrent: 4`, and 9 items

```ts
Yielded(
  [1, 2, 3, 4, 5, 6, 7, 8, 9],
  Yielded.filter(check), // 20 ms
  Yielded.compose(Yielded.map(fetch), { concurrent: 4 }), // 60 ms
  Yielded.map(save), // 20 ms
  { concurrent: 4 },
);
```

![concurrent 4 and 9 items: rule 6a, rule 6b, and today's code](concurrency/concurrent-4.svg)

The first timeline is the trace. One runner stays until 80 ms while the others check items 5 to 7, which then wait for room. At 80 ms three runners save and one stays, so item 4 waits 20 ms. By 6b nothing is checked from 20 to 100 ms, and the 9 items go through in three rounds. The code is the trace, call by call.

### Questions

1. Does a `check` start while the composed operator is full (6a, the trace for `concurrent: 4`) or not (6b, the trace for `concurrent: 2`)? **Built with 6a** (decision 11), which the maintainer was told before saying to rebuild. 6b is one condition in `src/crews/line.ts`.
2. Does rule 5 hold, one runner staying whenever the composed operator holds an item? **Built so for `concurrent` 2 and up.** One runner keeps decision 6. It costs time: see "Nobody stays".
3. Does an item count in the composed operator until it is taken out (rule 4), or only while its call goes on? **Built as rule 4.**
4. Is an ordered pipeline built from runners, as in the traces? **Yes** (decision 11).
5. New: should calls that end at the same moment give the same as the trace with real timers too (decision 11)? As built, item 6 of `concurrent: 3` is checked at 40 ms, not 120.
