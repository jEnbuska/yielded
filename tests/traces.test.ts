import { describe, expect, test } from "vitest";
import { Yielded, type IYieldedOperator } from "../src/index.ts";

// When each call starts in an ordered pipeline around a composed operator:
// the maintainer's traces of docs/concurrency-decisions.md, on a clock.

/**
 * A clock that moves only when nothing else can go on, so the times are
 * exact. Calls that end at the same moment:
 *
 * - `"together"`: are all over before the pipeline looks at any of them, as
 *   the traces are written;
 * - `"in turns"`: end one after another, each in a turn of its own, as with
 *   real timers. The pipeline then goes on with the first before it knows of
 *   the second.
 */
type ITies = "together" | "in turns";

function createClock(ties: ITies = "together") {
  let now = 0;
  const timers: { at: number; wake: () => void }[] = [];
  const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
  return {
    now: () => now,
    sleep: (ms: number) =>
      new Promise<void>((wake) => timers.push({ at: now + ms, wake })),
    /** Lets time pass until `result` settles. */
    async run<T>(result: Promise<T>): Promise<T> {
      let isSettled = false;
      const settle = () => void (isSettled = true);
      result.then(settle, settle);
      while (true) {
        await turn();
        await turn();
        if (isSettled) return result;
        if (timers.length === 0) throw new Error("Nothing is running");
        // Those of one moment in the order they were set.
        timers.sort((a, b) => a.at - b.at);
        now = timers[0]!.at;
        const count =
          ties === "together"
            ? timers.filter((timer) => timer.at === now).length
            : 1;
        for (const timer of timers.splice(0, count)) timer.wake();
      }
    },
  };
}

type IExample = {
  items: number;
  /** Of the pipeline. */
  concurrent: number;
  /** `concurrent` of the composed operator. */
  fetches: number;
  /** How long a `save` takes. */
  save?: number;
  ties?: ITies;
};

/**
 * `Yielded(ids, filter(check), compose(map(fetch), { concurrent }), map(save))`
 * with a `check` of 20 ms and a `fetch` of 60: when each call started, as
 * `item@ms`, and when the last one ended.
 */
async function run({ items, concurrent, fetches, save = 20, ties }: IExample) {
  const clock = createClock(ties);
  const starts = {
    check: [] as string[],
    fetch: [] as string[],
    save: [] as string[],
  };
  const call =
    <T>(name: keyof typeof starts, ms: number, answer: (item: number) => T) =>
    async (item: number) => {
      starts[name].push(`${item}@${clock.now()}`);
      await clock.sleep(ms);
      return answer(item);
    };
  const result = Yielded(
    Array.from({ length: items }, (_, index) => index + 1),
    Yielded.filter(call("check", 20, () => true)),
    Yielded.compose(Yielded.map(call("fetch", 60, (item) => item)), {
      concurrent: fetches,
    }),
    Yielded.map(call("save", save, (item) => item)),
    { concurrent },
  ).toArray();
  expect(await clock.run(result)).toHaveLength(items);
  return {
    check: starts.check.join(" "),
    fetch: starts.fetch.join(" "),
    save: starts.save.join(" "),
    done: clock.now(),
  };
}

describe("an ordered pipeline around a composed operator", () => {
  // Fails with a compose as a generator (#421's prototype):
  // a compose has no runners of its own: "a composed operator as a generator" below has the prototype's times.
  test.fails("concurrent 3: one runner stays while the composed operator holds an item", async () => {
    expect(await run({ items: 6, concurrent: 3, fetches: 4 })).toEqual({
      // 4 and 5 by two runners, while the third stays. 6 only once 5, which
      // waited for room, is in, and two runners are idle again.
      check: "1@0 2@0 3@0 4@20 5@20 6@120",
      // 5 gets in as soon as 1 is taken out.
      fetch: "1@20 2@20 3@20 4@40 5@80 6@140",
      // 3 is ready at 80 ms too, and waits for one of the two that save.
      save: "1@80 2@80 3@100 4@100 5@140 6@200",
      done: 220,
    });
  });

  // Fails with a compose as a generator (#421's prototype):
  // a compose has no runners of its own: "a composed operator as a generator" below has the prototype's times.
  test.fails("concurrent 4 and 9 items: items are checked while the composed operator is full", async () => {
    expect(await run({ items: 9, concurrent: 4, fetches: 4 })).toEqual({
      // 5 to 7 at 20 ms, by three runners. No more while they wait for room.
      check: "1@0 2@0 3@0 4@0 5@20 6@20 7@20 8@100 9@100",
      fetch: "1@20 2@20 3@20 4@20 5@80 6@80 7@80 8@120 9@140",
      // Three at a time: 4 waits for a runner.
      save: "1@80 2@80 3@80 4@100 5@140 6@140 7@140 8@180 9@200",
      done: 220,
    });
  });

  // Fails with a compose as a generator (#421's prototype):
  // a compose has no runners of its own: "a composed operator as a generator" below has the prototype's times.
  test.fails("concurrent 2: one call of the pipeline's own at a time while the composed operator holds an item", async () => {
    expect(await run({ items: 6, concurrent: 2, fetches: 4 })).toEqual({
      check: "1@0 2@0 3@20 4@40 5@60 6@160",
      fetch: "1@20 2@20 3@40 4@60 5@80 6@180",
      // 5 is the last one in there, so nobody stays for it: it is saved
      // beside 4, and 6 is checked once a runner is idle.
      save: "1@80 2@100 3@120 4@140 5@140 6@240",
      done: 260,
    });
  });

  // Fails with a compose as a generator (#421's prototype):
  // a compose has no runners of its own: "a composed operator as a generator" below has the prototype's times.
  test.fails("concurrent 3, with real timers: an item is checked if the one before it got in before the next one waits for room", async () => {
    // The checks of 4 and 5 end at 40 ms, one after the other. When 4 is in,
    // 5 isn't waiting for room yet, and two runners are idle: 6 is checked.
    const times = await run({
      items: 6,
      concurrent: 3,
      fetches: 4,
      ties: "in turns",
    });
    expect(times).toEqual({
      check: "1@0 2@0 3@0 4@20 5@20 6@40",
      fetch: "1@20 2@20 3@20 4@40 5@80 6@80",
      save: "1@80 2@80 3@100 4@100 5@140 6@140",
      done: 160,
    });
  });

  test("the pipeline's own calls never exceed its concurrent", async () => {
    // `check` and `save` of 40 ms and a `fetch` of 30: an item comes out
    // while two are checked.
    const clock = createClock("in turns");
    const running = { own: 0, most: 0 };
    const own =
      <T>(answer: (item: number) => T) =>
      async (item: number) => {
        running.most = Math.max(running.most, ++running.own);
        await clock.sleep(40);
        running.own--;
        return answer(item);
      };
    const result = Yielded(
      [1, 2, 3, 4, 5, 6],
      Yielded.filter(own(() => true)),
      Yielded.compose(
        Yielded.map(async (item: number) => {
          await clock.sleep(30);
          return item;
        }),
        { concurrent: 2 },
      ),
      Yielded.map(own((item) => item)),
      { concurrent: 2 },
    ).toArray();
    expect(await clock.run(result)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(running.most).toBe(2);
  });
});

// #421's prototype: a composed operator is a generator, as every operator is.
// The pipeline's runners make its calls, and its own `concurrent` is how
// many of its generators there are.
describe("a composed operator as a generator", () => {
  test("concurrent 3 and a composed operator of 3: each runner takes an item all the way", async () => {
    expect(await run({ items: 6, concurrent: 3, fetches: 3 })).toEqual({
      // The pipeline holds 3 items. 4 is read once 1 is out, at 100 ms.
      check: "1@0 2@0 3@0 4@100 5@100 6@100",
      fetch: "1@20 2@20 3@20 4@120 5@120 6@120",
      save: "1@80 2@80 3@80 4@180 5@180 6@180",
      done: 200,
    });
  });

  test("a count below the pipeline's: the items wait for room in it", async () => {
    expect(await run({ items: 6, concurrent: 3, fetches: 2 })).toEqual({
      // 6 is read only once 3 is out, at 160 ms: 3 waited for room first.
      check: "1@0 2@0 3@0 4@100 5@100 6@160",
      // 3 gets in when 1 is taken out, and 5 when 3 is.
      fetch: "1@20 2@20 3@80 4@120 5@140 6@180",
      save: "1@80 2@80 3@140 4@180 5@200 6@240",
      done: 260,
    });
  });

  test("a count above the pipeline's changes nothing: it has no runners of its own", async () => {
    const three = await run({ items: 6, concurrent: 3, fetches: 3 });
    expect(await run({ items: 6, concurrent: 3, fetches: 4 })).toEqual(three);
  });

  test("a composed operator with a count throws in another one, which takes one item at a time through it", () => {
    const inner = Yielded.compose(
      Yielded.map((n: number) => n),
      { concurrent: 2 },
    );
    expect(() =>
      Yielded([1], Yielded.compose(inner, { concurrent: 2 }), {
        concurrent: 2,
      }),
    ).toThrow("needs more than one runner");
  });

  test("each of its generators has its own of the operators in it, whatever its order", async () => {
    const prepend = () =>
      async function* (): IYieldedOperator<number> {
        yield { type: "WRITE", data: 0 };
        while (true) yield { type: "WRITE", data: yield { type: "READ" } };
      };
    const result = Yielded(
      [1],
      Yielded.compose(prepend, { concurrent: [2, "one-per-step"] }),
      { concurrent: 2 },
    );
    expect(await result.toArray()).toEqual([0, 0, 1]);
  });
});

describe("one runner around a composed operator", () => {
  test("stays with it while it has an item, so each item is saved before the next is checked", async () => {
    expect(await run({ items: 3, concurrent: 1, fetches: 1 })).toEqual({
      check: "1@0 2@100 3@200",
      fetch: "1@20 2@120 3@220",
      save: "1@80 2@180 3@280",
      done: 300,
    });
  });

  test("a composed operator that works on several items at once throws there", async () => {
    await expect(run({ items: 3, concurrent: 1, fetches: 2 })).rejects.toThrow(
      "needs more than one runner",
    );
  });
});
