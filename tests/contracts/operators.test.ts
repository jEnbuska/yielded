import { describe, expect, test, vi } from "vitest";
import { awaitsIn, errorsOf, failuresIn, type IHook } from "../utils/cases.ts";
import { flowsOf } from "../utils/flows.ts";
import { operators, runOperator } from "../utils/operators.ts";
import { sleep } from "../utils/sleep.ts";

// What every operator does, run for each one in the operator table, in
// every flow it has (tests/CLAUDE.md). An operator's own file tests only
// what's its own.

describe.each(Object.entries(operators))("%s", (_, spec) => {
  const { input = [1, 2, 3], args } = spec.example;

  describe.each(flowsOf(spec))("%s", (flow) => {
    test("reads nothing until it's read", async () => {
      const { log, output } = runOperator(flow, spec, input, args);
      expect(log.reads).toBe(0);
      await output.next();
      expect(log.reads).toBeGreaterThan(0);
    });

    test("yields nothing from an empty input", async () => {
      const { output } = runOperator(flow, spec, [], args);
      expect(await output.toArray()).toStrictEqual([]);
    });

    test("closes its input when it's returned early", async () => {
      const { log, output } = runOperator(flow, spec, input, args);
      await output.next();
      await output.return();
      expect(log.closed).toBe(true);
    });

    // As native Iterator helpers do. #409 adds the async flow and #413 the
    // parallel flow.
    test.runIf(flow === "sync")(
      "closes its input when it's returned before its first read",
      async () => {
        const { log, output } = runOperator(flow, spec, input, args);
        await output.return();
        expect(log.closed).toBe(true);
      },
    );

    test.each(errorsOf("input"))(
      "passes on the error its input throws: %s",
      async (_, error) => {
        const { output } = runOperator(flow, spec, input, args, {
          throwOnRead: 2,
          error,
        });
        await expect(output.toArray()).rejects.toBe(error);
      },
    );

    if (!spec.callback) return;
    const withCallback = spec.callback;

    test("doesn't call its callback on an empty input", async () => {
      const hook = vi.fn<IHook>();
      await runOperator(flow, spec, [], withCallback(hook)).output.toArray();
      expect(hook).not.toHaveBeenCalled();
    });

    describe.each(failuresIn(spec, flow))(
      "a callback that %s",
      (_, fail, error) => {
        test("rejects with its error and closes the input", async () => {
          const { log, output } = runOperator(
            flow,
            spec,
            [1, 2, 3, 4, 5, 6],
            withCallback(fail),
          );
          await expect(output.toArray()).rejects.toBe(error);
          expect(log.closed).toBe(true);
          // The parallel flow may have read ahead, up to `parallel` items.
          expect(log.reads).toBeLessThanOrEqual(flow === "parallel" ? 4 : 2);
        });

        test("starts no callback once its error has reached the reader", async () => {
          const hook = vi.fn<IHook>(fail);
          const { output } = runOperator(
            flow,
            spec,
            [1, 2, 3, 4, 5, 6],
            withCallback(hook),
          );
          await expect(output.toArray()).rejects.toBe(error);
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
        const { output } = runOperator(
          flow,
          spec,
          [1, 2, 3],
          withCallback(async (n: number) => {
            if (n === 1) throw new Error("callback");
          }),
          { throwOnRead: 3 },
        );
        await expect(output.toArray()).rejects.toThrow("callback");
        await sleep(10);
        expect(unhandled).not.toHaveBeenCalled();
      } finally {
        process.off("unhandledRejection", unhandled);
      }
    });

    test("starts no callback after a slow one fails, even with calls waiting (#270)", async () => {
      let failed = false;
      const late: unknown[] = [];
      const { output } = runOperator(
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
      await expect(output.toArray()).rejects.toThrow("callback");
      await sleep(20);
      expect(late).toStrictEqual([]);
    });

    if (flow !== "parallel") return;

    test.each([1, 3])("runs up to %i callbacks at once", async (parallel) => {
      let running = 0;
      let most = 0;
      const { output } = runOperator(
        flow,
        spec,
        [1, 2, 3, 4, 5, 6],
        withCallback(async () => {
          most = Math.max(most, ++running);
          await sleep(1);
          running--;
        }),
        { parallel },
      );
      await output.toArray();
      expect(most).toBe(parallel);
    });
  });
});
