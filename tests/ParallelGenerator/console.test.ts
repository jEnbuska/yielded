import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Yielded } from "../../src/index.ts";

describe("parallel flow writes nothing to the console", () => {
  const spies: ReturnType<typeof vi.spyOn>[] = [];
  beforeEach(() => {
    for (const method of ["warn", "error", "log", "info", "debug"] as const) {
      spies.push(vi.spyOn(console, method).mockImplementation(() => {}));
    }
  });
  afterEach(() => {
    for (const spy of spies.splice(0)) spy.mockRestore();
  });

  function expectNoConsoleOutput() {
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  }

  test("when a resolver rejects for an empty reduce", async () => {
    await expect(
      Yielded.from<number>([])
        .parallel(2)
        .reduce((a, b) => a + b),
    ).rejects.toThrowError(TypeError);
    expectNoConsoleOutput();
  });

  test("when a resolver's callback throws", async () => {
    await expect(
      Yielded.from([1, 2])
        .parallel(2)
        .some(() => {
          throw new Error("boom");
        }),
    ).rejects.toThrowError("boom");
    expectNoConsoleOutput();
  });

  test("when an operator's callback throws", async () => {
    await expect(
      Yielded.from([1, 2, 3])
        .parallel(2)
        .map((n) => {
          if (n > 0) throw new Error("boom");
          return n;
        })
        .batch((acc) => acc.length < 2)
        .toArray(),
    ).rejects.toThrowError("boom");
    expectNoConsoleOutput();
  });

  test("when the source throws", async () => {
    function* source() {
      yield 1;
      throw new Error("source boom");
    }
    await expect(
      Yielded.from(source())
        .parallel(2)
        .map((n) => n * 2)
        .toArray(),
    ).rejects.toThrowError("source boom");
    expectNoConsoleOutput();
  });
});
