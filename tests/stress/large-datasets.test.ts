import { describe, expect, test } from "vitest";
import { Yielded } from "../../src/index.ts";

// Large inputs through a whole pipeline (`pnpm test:perf`).

function* naturals(count: number) {
  for (let n = 1; n <= count; n++) yield n;
}

describe("large datasets", () => {
  test("a million items with nothing to await", async () => {
    const result = await Yielded(
      naturals(1_000_000),
      Yielded.map((n) => n * 2),
      Yielded.filter((n) => n % 3 === 0),
      Yielded.flatMap((n) => [n, n]),
      Yielded.batch((acc) => acc.length < 100),
      Yielded.map((group) => group.length),
    ).sumBy((size) => size);
    expect(result).toBe(666_666);
  });

  test("a hundred thousand items awaited one at a time", async () => {
    const result = await Yielded(
      naturals(100_000),
      Yielded.map((n) => Promise.resolve(n)),
      Yielded.filter((n) => n % 2 === 0),
    ).count();
    expect(result).toBe(50_000);
  });

  test("fifty thousand items through a concurrent block", async () => {
    const result = await Yielded(
      naturals(50_000),
      Yielded.compose(
        Yielded.map((n) => Promise.resolve(n)),
        {
          concurrent: [10, "unordered"],
        },
      ),
      { concurrent: 2 },
    ).sumBy((n) => n);
    expect(result).toBe((50_000 * 50_001) / 2);
  });

  test("a deep pipeline of thirty operators", async () => {
    const increment = () => Yielded.map((n: number) => n + 1);
    const pipeline = Yielded as unknown as (...args: unknown[]) => {
      toArray(): Promise<number[]>;
    };
    const result = await pipeline(
      naturals(10_000),
      ...Array.from({ length: 30 }, increment),
    ).toArray();
    expect(result.at(0)).toBe(31);
    expect(result.at(-1)).toBe(10_030);
  });
});
