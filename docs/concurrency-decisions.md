# Concurrency decisions

How a pipeline with a count runs, decision by decision, each with its code and a timeline. It is a working document of [#421](https://github.com/jEnbuska/yielded/issues/421), the runner rewrite on `beta`: it records what the maintainer decided and what is still open, and it changes as the design does. A new decision is added here with its date, its code and its timeline, and anything it contradicts is said beside it.

## How to read a timeline

- A box is one call of a callback, with the item's number in it. A dashed box is an item that is ready and waits for the next operator.
- A timeline is either **measured** or **simulated**, and its title says which.
  - Measured: the code of `src/`, run on a clock that moves only when every callback waits, so the times are exact.
  - Simulated: the rules written beside it, applied by a script. Nothing in `src/` does it.
- The letters are runners. `A`, `B` and `C` are the pipeline's, and `a` to `d` those of the composed operator. A row is a runner, so a box on row `B` is a call that runner `B` made.
- Numbered rows are in measured timelines of an ordered pipeline with a count above 1. It has no runners today (see [the trace](#the-trace-runners-in-an-ordered-pipeline)): each operator has a copy for each item it holds, and a row is a copy.
- The callbacks take 20 ms for `check` and `save` and 60 ms for `fetch`, unless a section says otherwise.

## Decided

### 1. A count and an order

```ts
Yielded(source, ...operators); // one item at a time
Yielded(source, ...operators, { concurrent: 3 }); // "many-per-step"
Yielded(source, ...operators, { concurrent: [3, "one-per-step"] });
Yielded(source, ...operators, { concurrent: [3, "unordered"] });
Yielded.compose(...operators, { concurrent: 2 }); // an operator with its own count
```

- `"many-per-step"` and `"one-per-step"` give the items in the source's order. `"unordered"` gives each as it is ready.
- A count of 1 is `"one-per-step"`. `[1, "unordered"]` and `[1, "many-per-step"]` throw a `RangeError`: "Throw for both".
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

### 4. The pipeline's own operators share the pipeline's count

```ts
// Up to 5 calls of `a` and `c` together, not 5 of each.
Yielded(source, a, Yielded.compose(b), c, { concurrent: 5 });
```

> That is not correct. It should be 5.

Decided 2026-12-18, after a version that gave the operators before and after a composed one a count each. Test: "the pipeline's own operators before and after it share the pipeline's count".

### 5. A composed operator in another multiplies only in `"unordered"`

```ts
const fetchTwo = Yielded.compose(Yielded.resolve(Yielded.map(fetchUser)), {
  concurrent: 2,
});

Yielded(ids, fetchTwo, { concurrent: [3, "unordered"] }); // up to 6 fetchUser calls
Yielded(ids, fetchTwo, { concurrent: 3 }); // up to 2
```

> 2 fetchUser calls at once is the righty answer

Decided 2026-12-18. In `"unordered"` each of the 3 runners has its own copy of the composed operator. In the ordered orders there is one, which every item goes through. Test: "its count is for each runner of an unordered one around it, so the counts multiply".

### 6. A runner awaits one answer at a time

```ts
Yielded(
  ids,
  Yielded.resolve(Yielded.filter(checkIsExistingUserId)),
  Yielded.compose(Yielded.resolve(Yielded.map(fetchUser)), { concurrent: 2 }),
  Yielded.resolve(Yielded.map(enrichUserDetails)),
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

Decided 2026-12-18. The pipeline has one runner, `A`. An answer it waits for inside the composed operator stops that operator's own runner, not `A`, so `A` filters item 2 while user 1 is fetched. Test: "with one item at a time, the pipeline's own operators await one answer at a time".

![One runner filters and enriches one at a time while up to 2 users are fetched](concurrency/one-at-a-time.svg)

### 7. An ordered pipeline gives what one item at a time gives

With every order but `"unordered"` the result is the same as with one item at a time: the items, their order, and where an error comes. `tests/stress/random-orders.test.ts` checks it on random pipelines.

## Open

### What an ordered count limits around a composed operator

```ts
Yielded(
  [1, 2, 3, 4, 5, 6],
  Yielded.resolve(Yielded.filter(check)),
  Yielded.compose(Yielded.resolve(Yielded.map(fetch)), { concurrent: 4 }),
  Yielded.resolve(Yielded.map(save)),
  { concurrent: 2 },
);
```

|                               | A: the compose has its own budget | B: everything shares the 2 |
| ----------------------------- | --------------------------------- | -------------------------- |
| What the 2 limits             | `check` and `save` calls together | every item in the pipeline |
| `fetch` calls at once         | up to 4                           | up to 2                    |
| Items in the pipeline at once | up to 6                           | up to 2                    |

![Reading A is done in 220 ms with 4 fetches at once, reading B in 300 ms with 2](concurrency/reading-a-b.svg)

Not decided in so many words. Decision 6 and the trace below both have more fetches at once than the pipeline's count, which is reading A.

### The trace: runners in an ordered pipeline

The maintainer's trace of 2026-12-18 for the code above, as they corrected it the same day. In the first version `A` and `B` saved items 1 and 2 at once.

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

The rules it follows, as the simulated timelines apply them:

1. The pipeline has a runner for each of its count: `A` and `B`. A runner makes one of the pipeline's own calls at a time, so those never exceed the count.
2. The composed operator has runners of its own, `a` to `d`, and `A` and `B` share them.
3. A runner that is free takes what the composed operator has ready before it starts a new `check`. The one that has waited longest goes first.
4. No `check` starts that the composed operator has no room for.
5. The first runner to give an empty composed operator an item waits there until an item comes out.
6. The runner whose item fills the composed operator waits until that item comes out.

What it contradicts, or differs from:

- **Rule 5 contradicts decision 6.** With one runner, the runner that waits is the only one. Nothing would then filter item 2 while user 1 is fetched, the composed operator would never have 2 at once, and the four items of decision 6 would take 400 ms where they take 240. In decision 6 the runner goes on to the next `filter`.
- **Rule 6 contradicts decision 6 too.** There the runner waits only while the composed operator is full ("If there is already to 2 fetchUsers ongoing"), and enriches user 1 as soon as it is fetched. By rule 6 it would wait for user 2, the item that filled it. In the trace `B` waits from 60 to 120 ms for item 4, while item 2 is ready from 80 and item 3 from 100, so `save` runs one at a time, on `A`, where the count is 2.
- **Rules 5 and 6 cost 20 to 40 ms in each of the four examples below**, against the same runners with rules 1 to 4 only.
- **Rules 1 and 2 are not how an ordered pipeline is built today.** It has no runners. Each operator has copies, one for each item it holds, and the count is of items, not of calls. Only `"unordered"` has runners, and there each has its own copy of the composed operator (decision 5), where `A` and `B` here share one. The trace is an ordered pipeline built from runners, which would replace `src/crews/line.ts`.
- **Rule 4 agrees with decision 6** ("we do not process mapping nor filtering"), and differs from an ordered pipeline today, which checks ahead: in the measured timelines below, items 5 and 6 are checked while the composed operator is full, and then wait.

Counting items is also behind two things an ordered pipeline does today:

- **One call more than the count.** An item in the composed operator isn't counted, so when it comes out while 2 are checked, `save` starts as the third. Here `check` and `save` take 40 ms and `fetch` 30.

  ![Today's code runs check 3, check 4 and save 1 at once; with runners save 1 waits](concurrency/over-the-count.svg)

- **Fewer calls than the count.** Items that were checked ahead and wait for the composed operator are counted, so `save` runs one at a time in "A count of 2" and "A count of 2, and a slow save" below.

Neither can happen with runners: a call needs a runner, and there are as many as the count.

### The four examples

Each has three timelines: the trace's rules, runners with rules 1 to 4 only, which wait only when nothing is ready, and the code as it is.

| Example                       | The trace | Rules 1 to 4 only | Today's code |
| ----------------------------- | --------- | ----------------- | ------------ |
| A count of 2                  | 240 ms    | 220 ms            | 220 ms       |
| A count of 3                  | 220 ms    | 200 ms            | 180 ms       |
| A count of 2, and a slow save | 470 ms    | 430 ms            | 530 ms       |
| A count of 3, and a slow save | 360 ms    | 340 ms            | 350 ms       |

#### A count of 2

```ts
Yielded(
  [1, 2, 3, 4, 5, 6],
  Yielded.resolve(Yielded.filter(check)), // 20 ms
  Yielded.compose(Yielded.resolve(Yielded.map(fetch)), { concurrent: 4 }), // 60 ms
  Yielded.resolve(Yielded.map(save)), // 20 ms
  { concurrent: 2 },
);
```

![A count of 2: the trace, runners with rules 1 to 4 only, and today's code](concurrency/count-2.svg)

The first timeline is the trace, line for line. `B` waits from 60 to 120 ms for item 4, and items 2 and 3 each wait 20 ms for `A`. In today's code `save` runs one at a time from 80 to 160 ms, because items 5 and 6 were checked ahead.

#### A count of 3

The same with `{ concurrent: 3 }`.

![A count of 3: the trace, runners with rules 1 to 4 only, and today's code](concurrency/count-3.svg)

In the trace `B` fills the composed operator with item 4 and waits for it until 100 ms, so item 3 waits from 80. Today's code is the quickest, because it checks items 5 and 6 while the composed operator is full, which rule 4 doesn't.

#### A count of 2, and a slow save

`save` takes 90 ms, 1.5 times a `fetch`, with `{ concurrent: 2 }`.

![A count of 2 with a slow save: the trace, runners with rules 1 to 4 only, and today's code](concurrency/count-2-slow-save.svg)

In the trace item 2 waits from 80 to 120 ms for `B`, which waits for item 4. Today's code is the slowest: `save` runs one at a time until 350 ms, while items 5 and 6 wait from 60 ms on.

#### A count of 3, and a slow save

`save` takes 90 ms, with `{ concurrent: 3 }`.

![A count of 3 with a slow save: the trace, runners with rules 1 to 4 only, and today's code](concurrency/count-3-slow-save.svg)

In the trace item 3 waits from 80 to 100 ms for `B`, which waits for item 4. Until 230 ms today's code runs 2 `save` calls at once where the count is 3.

### Questions

1. Do rules 5 and 6 hold? They contradict decision 6 and cost time in each example. If they hold, what does the one runner of decision 6 do?
2. Is an ordered pipeline built from runners, as in the trace, in place of the copies it has today?
3. Does anything start a `check` while the composed operator is full (rule 4)?
