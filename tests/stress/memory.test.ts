import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { expect, test } from "vitest";
import { Yielded } from "../../src/index.ts";

// What a long pipeline keeps in memory (`pnpm test:perf`).

setFlagsFromString("--expose-gc"); // the heap is read right after a collection, or what it holds is mostly garbage
const collectGarbage = runInNewContext("gc") as () => void;

function heapInMegabytes() {
  collectGarbage();
  return process.memoryUsage().heapUsed / 1e6;
}

function* naturals() {
  for (let n = 1; ; n++) yield n;
}

test("the items that pass a call that hasn't answered leave nothing in memory", async () => {
  const slow = Promise.withResolvers<number>();
  const pipeline = Yielded(
    naturals(),
    Yielded.map((n) => (n === 1 ? slow.promise : n)), // the first item's call hasn't answered, and the others pass it
    { concurrent: [3, "unordered"] },
  );
  const read = async (count: number) => {
    for (let i = 0; i < count; i++) await pipeline.next();
  };

  await read(10_000); // what the pipeline needs to run is there by now
  const before = heapInMegabytes();
  await read(100_000);
  const grown = heapInMegabytes() - before;

  slow.resolve(1); // or the pipeline would wait for it when it closes
  await pipeline.return();
  expect(grown).toBeLessThan(5); // it was 48 MB: half a kilobyte for each item that passed
});
