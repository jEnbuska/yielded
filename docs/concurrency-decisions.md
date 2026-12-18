# Concurrency decisions

How a pipeline with a count runs, decision by decision, each with its code and a timeline. It is a working document of [#421](https://github.com/jEnbuska/yielded/issues/421), the runner rewrite on `beta`: it records what the maintainer decided and what is still open, and it changes as the design does. A new decision is added here with its date, its code and its timeline, and anything it contradicts is said beside it.

## How to read a timeline

- A box is one call of a callback, with the item's number in it. A dashed box is an item that is ready and waits for the next operator.
- A timeline is either **measured** or **simulated**, and its title says which.
  - Measured: the code of `src/`, run on a clock that moves only when every callback waits, so the times are exact.
  - Simulated: the rules written beside it, applied by a script. Nothing in `src/` does it.
- The letters are runners. `A`, `B` and `C` are the pipeline's, and `a` to `d` those of the composed operator. A row is a runner, so a box on row `B` is a call that runner `B` made.
- The `idle` rows of a simulated timeline show each of the pipeline's runners when it makes no call: it waits at the composed operator, or it is free and has nothing to do.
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

The maintainer's traces of 2026-12-18 for the code above: one for a count of 2, and one for a count of 3. `check` and `save` take 20 ms and `fetch` 60.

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

> I might have been a bit inconsistent who does what work but it should be always predictable who picks next work

The rules that give both traces, as the simulated timelines apply them:

1. The pipeline has a runner for each of its count. A runner makes one of the pipeline's own calls at a time, so those never exceed the count.
2. The composed operator has runners of its own, `a` to `d`, which the pipeline's runners share.
3. The runners that are free stand in a queue: the one that has been free longest takes the next work. It takes an item that is ready before it starts a new `check`.
4. The composed operator holds up to 4 items, and an item counts until a runner takes it out ("A exit makes room for C"). No `check` starts while it is full, and an item that was checked meanwhile waits for room, as item 5 does in the second trace.
5. The first runner to give an empty composed operator an item waits there until an item comes out.
6. The runner whose item fills the composed operator waits until that item comes out, or until another runner's item fills it ("C release B to save").

Rule 3 gives every line of the second trace, and every line of the first but its last two, which are at the same time: there `B` saves item 5 and `A` item 6.

What the rules contradict, or differ from:

- **Rule 5 contradicts decision 6.** With one runner, the runner that waits is the only one. Nothing would then filter item 2 while user 1 is fetched, the composed operator would never have 2 at once, and the four items of decision 6 would take 400 ms where they take 240. In decision 6 the runner goes on to the next `filter`.
- **Rule 6 contradicts decision 6 too.** There the runner waits only while the composed operator is full ("If there is already to 2 fetchUsers ongoing"), and enriches user 1 as soon as it is fetched. By rule 6 it would wait for user 2, the item that filled it.
- **Rules 5 and 6 cost time**: up to 140 ms in the examples below, against the same runners with rules 1 to 4 only. A runner waits at the composed operator while an item is ready for it to save.
- **Rule 4 may contradict what was said for decision 6**: "there can be multiple composed resolved so the 'active composed WRITE's' awailable might exceed concurrent number". If only the calls that are going on count, item 5 of the second trace doesn't fill the composed operator at 80 ms, and nothing makes `C` wait.
- **Rules 1 and 2 are not how an ordered pipeline is built today.** It has no runners. Each operator has copies, one for each item it holds, and the count is of items, not of calls. Only `"unordered"` has runners, and there each has its own copy of the composed operator (decision 5), where the runners here share one. The traces are an ordered pipeline built from runners, which would replace `src/crews/line.ts`.

Counting items is also behind two things an ordered pipeline does today:

- **One call more than the count.** An item in the composed operator isn't counted, so when it comes out while 2 are checked, `save` starts as the third. Here `check` and `save` take 40 ms and `fetch` 30.

  ![Today's code runs check 3, check 4 and save 1 at once; with runners save 1 waits](concurrency/over-the-count.svg)

- **Fewer calls than the count.** Items that were checked ahead and wait for the composed operator are counted, so `save` runs one at a time in "A count of 2" and "A count of 4, and 9 items" below.

Neither can happen with runners: a call needs a runner, and there are as many as the count.

### The examples

Each has three timelines: rules 1 to 6, rules 1 to 4 only, and the code as it is.

| Example                       | Rules 1 to 6 | Rules 1 to 4 only | Today's code |
| ----------------------------- | ------------ | ----------------- | ------------ |
| A count of 2                  | 240 ms       | 220 ms            | 220 ms       |
| A count of 3                  | 220 ms       | 160 ms            | 180 ms       |
| A count of 2, and a slow save | 470 ms       | 430 ms            | 530 ms       |
| A count of 3, and a slow save | 400 ms       | 260 ms            | 350 ms       |
| A count of 4, and 9 items     | 300 ms       | 300 ms            | 280 ms       |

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

![A count of 2: rules 1 to 6, rules 1 to 4 only, and today's code](concurrency/count-2.svg)

The first timeline is the first trace. `B` waits from 60 to 120 ms for item 4, and items 2 and 3 each wait 20 ms for `A`. In today's code `save` runs one at a time from 80 to 160 ms, because items 5 and 6 were checked ahead.

#### A count of 3

The same with `{ concurrent: 3 }`.

![A count of 3: rules 1 to 6, rules 1 to 4 only, and today's code](concurrency/count-3.svg)

The first timeline is the second trace, line for line. `C` waits from 40 to 140 ms: for room until 80, and then because item 5 filled the composed operator. Item 3 waits from 80 to 100 ms, and item 6 is checked only at 120. With rules 1 to 4 only, all three runners save at 80 ms and items 5 and 6 are fetched together.

#### A count of 2, and a slow save

`save` takes 90 ms, 1.5 times a `fetch`, with `{ concurrent: 2 }`.

![A count of 2 with a slow save: rules 1 to 6, rules 1 to 4 only, and today's code](concurrency/count-2-slow-save.svg)

By rules 1 to 6 item 2 waits from 80 to 120 ms for `B`, which waits for item 4. Today's code is the slowest: `save` runs one at a time until 350 ms, while items 5 and 6 wait from 60 ms on.

#### A count of 3, and a slow save

`save` takes 90 ms, with `{ concurrent: 3 }`.

![A count of 3 with a slow save: rules 1 to 6, rules 1 to 4 only, and today's code](concurrency/count-3-slow-save.svg)

By rules 1 to 6 `C` waits until 140 ms, so 2 `save` calls run at once where the count is 3, and item 6 is checked only at 230 ms. With rules 1 to 4 only, three run at once from 80 ms on.

#### A count of 4, and 9 items

```ts
Yielded(
  [1, 2, 3, 4, 5, 6, 7, 8, 9],
  Yielded.resolve(Yielded.filter(check)), // 20 ms
  Yielded.compose(Yielded.resolve(Yielded.map(fetch)), { concurrent: 4 }), // 60 ms
  Yielded.resolve(Yielded.map(save)), // 20 ms
  { concurrent: 4 },
);
```

![A count of 4 and 9 items: rules 1 to 6, rules 1 to 4 only, and today's code](concurrency/count-4.svg)

The four runners fill the composed operator at once, so all of them are stopped until 80 ms with or without rules 5 and 6: `A` and `D` wait by those rules, and `B` and `C` have nothing to do. By rule 3 `B` and `C` are first in the queue, so they save items 1 and 2. Today's code checks items 5 to 8 ahead, and then runs `save` one at a time from 80 to 140 ms.

### Questions

1. Do rules 5 and 6 hold? They contradict decision 6 and cost time. If they hold, what does the one runner of decision 6 do?
2. Does an item count in the composed operator until it is taken out (rule 4), or only while its call goes on?
3. Is the queue of rule 3 the way to say who takes the next work?
4. Is an ordered pipeline built from runners, as in the traces, in place of the copies it has today?
