import { describe, expect, test } from "vitest";
import { Yielded } from "../src/index.ts";

// When each call starts in an ordered pipeline, on a clock. A composed
// operator is its operators written out, so it changes none of the times.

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
  /** Whether `fetch` is in a `Yielded.compose(…)`. */
  isComposed?: boolean;
  ties?: ITies;
};

/**
 * `Yielded(ids, filter(check), map(fetch), map(save), { concurrent })` with a
 * `check` of 20 ms, a `fetch` of 60 and a `save` of 20: when each call
 * started, as `item@ms`, and when the last one ended.
 */
async function run({ items, concurrent, isComposed, ties }: IExample) {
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
  const fetch = Yielded.map(call("fetch", 60, (item) => item));
  const result = Yielded(
    Array.from({ length: items }, (_, index) => index + 1),
    Yielded.filter(call("check", 20, () => true)),
    isComposed ? Yielded.compose(fetch) : fetch,
    Yielded.map(call("save", 20, (item) => item)),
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

describe("an ordered pipeline", () => {
  test("concurrent 3: each runner takes an item all the way, and the pipeline holds 3", async () => {
    expect(await run({ items: 6, concurrent: 3 })).toEqual({
      // 4 is read once 1 is out, at 100 ms.
      check: "1@0 2@0 3@0 4@100 5@100 6@100",
      fetch: "1@20 2@20 3@20 4@120 5@120 6@120",
      save: "1@80 2@80 3@80 4@180 5@180 6@180",
      done: 200,
    });
  });

  test("one runner: each item is saved before the next is checked", async () => {
    expect(await run({ items: 3, concurrent: 1 })).toEqual({
      check: "1@0 2@100 3@200",
      fetch: "1@20 2@120 3@220",
      save: "1@80 2@180 3@280",
      done: 300,
    });
  });

  test.each([
    { items: 6, concurrent: 3 },
    { items: 9, concurrent: 4 },
    { items: 6, concurrent: 2 },
    { items: 3, concurrent: 1 },
    { items: 6, concurrent: 3, ties: "in turns" },
  ] as const)(
    "a composed operator changes none of the times, with %j",
    async (example) => {
      const written = await run(example);
      expect(await run({ ...example, isComposed: true })).toEqual(written);
    },
  );

  test("its calls never exceed its concurrent", async () => {
    // `check` and `save` of 40 ms and a `fetch` of 30: an item comes out
    // while two are checked.
    const clock = createClock("in turns");
    const running = { now: 0, most: 0 };
    const counted =
      <T>(ms: number, answer: (item: number) => T) =>
      async (item: number) => {
        running.most = Math.max(running.most, ++running.now);
        await clock.sleep(ms);
        running.now--;
        return answer(item);
      };
    const result = Yielded(
      [1, 2, 3, 4, 5, 6],
      Yielded.filter(counted(40, () => true)),
      Yielded.compose(Yielded.map(counted(30, (item) => item))),
      Yielded.map(counted(40, (item) => item)),
      { concurrent: 2 },
    ).toArray();
    expect(await clock.run(result)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(running.most).toBe(2);
  });
});
