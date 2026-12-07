import { describe, expect, test, vi } from "vitest";
import { awaitsIn, errorsOf, failuresIn, type IHook } from "../utils/cases.ts";
import { flowsOf } from "../utils/flows.ts";
import { resolvers, runResolver } from "../utils/resolvers.ts";
import { sleep } from "../utils/sleep.ts";

// What every resolver does, run for each one in the resolver table, in
// every flow it has (tests/CLAUDE.md). A resolver's own file tests only
// what's its own.

describe.each(Object.entries(resolvers))("%s", (_, spec) => {
  const { input = [1, 2, 3], args } = spec.example;

  describe.each(flowsOf(spec))("%s", (flow) => {
    test(
      flow === "sync"
        ? "returns the value itself, not a Promise (#38)"
        : "returns a Promise",
      async () => {
        const result = runResolver(flow, spec, input, args).call();
        expect(result instanceof Promise).toBe(flow !== "sync");
        await result;
      },
    );

    test.each(errorsOf("input"))(
      "passes on the error its input throws: %s",
      async (_, error) => {
        const { result } = runResolver(flow, spec, input, args, {
          throwOnRead: 2,
          error,
        });
        await expect(result()).rejects.toBe(error);
      },
    );

    if (!spec.callback) return;
    const withCallback = spec.callback;

    test("doesn't call its callback on an empty input", async () => {
      const hook = vi.fn<IHook>();
      await runResolver(flow, spec, [], withCallback(hook))
        .result()
        .catch(() => {});
      expect(hook).not.toHaveBeenCalled();
    });

    describe.each(failuresIn(spec, flow))(
      "a callback that %s",
      (_, fail, error) => {
        test("rejects with its error and closes the input", async () => {
          const { log, result } = runResolver(
            flow,
            spec,
            [1, 2, 3, 4, 5, 6],
            withCallback(fail),
          );
          await expect(result()).rejects.toBe(error);
          expect(log.closed).toBe(true);
          // The parallel flow may have read ahead, up to `parallel` items.
          expect(log.reads).toBeLessThanOrEqual(flow === "parallel" ? 4 : 2);
        });

        test("starts no callback once its error has reached the caller", async () => {
          const hook = vi.fn<IHook>(fail);
          const { result } = runResolver(
            flow,
            spec,
            [1, 2, 3, 4, 5, 6],
            withCallback(hook),
          );
          await expect(result()).rejects.toBe(error);
          const calls = hook.mock.calls.length;
          await sleep(5);
          expect(hook).toHaveBeenCalledTimes(calls);
        });
      },
    );

    if (!awaitsIn(spec, flow)) return;

    test("rejects with its callback's error, not a later one from its input, and leaves none unhandled", async () => {
      const unhandled = vi.fn<(reason: unknown) => void>();
      process.on("unhandledRejection", unhandled);
      try {
        const { result } = runResolver(
          flow,
          spec,
          [1, 2, 3],
          withCallback(async (n: number) => {
            if (n === 1) throw new Error("callback");
          }),
          { throwOnRead: 3 },
        );
        await expect(result()).rejects.toThrow("callback");
        await sleep(10);
        expect(unhandled).not.toHaveBeenCalled();
      } finally {
        process.off("unhandledRejection", unhandled);
      }
    });

    test("starts no callback after a slow one fails, even with calls waiting (#270)", async () => {
      let failed = false;
      const late: unknown[] = [];
      const { result } = runResolver(
        flow,
        spec,
        [1, 2, 3, 4, 5, 6],
        withCallback(async (n: number) => {
          if (failed) late.push(n);
          await sleep(n === 2 ? 10 : 1);
          if (n !== 2) return;
          failed = true;
          throw new Error("callback");
        }),
      );
      await expect(result()).rejects.toThrow("callback");
      await sleep(20);
      expect(late).toStrictEqual([]);
    });

    if (flow !== "parallel") return;

    test.each([1, 3])("runs up to %i callbacks at once", async (parallel) => {
      let running = 0;
      let most = 0;
      await runResolver(
        flow,
        spec,
        [1, 2, 3, 4, 5, 6],
        withCallback(async () => {
          most = Math.max(most, ++running);
          await sleep(1);
          running--;
        }),
        { parallel },
      ).result();
      expect(most).toBe(parallel);
    });
  });
});
