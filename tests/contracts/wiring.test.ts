import { describe, expect, test } from "vitest";
import {
  expectResult,
  flows,
  flowsOf,
  fromFlow,
  type IFlow,
} from "../utils/flows.ts";
import { operators } from "../utils/operators.ts";
import { resolvers } from "../utils/resolvers.ts";

// Each method in the tables is wired up in a pipeline (tests/CLAUDE.md):
// in each flow, `Yielded.from(...)` has it exactly where its table entry
// has that flow, and its example's result reaches the caller. The tables'
// own functions are tested in operators.test.ts and resolvers.test.ts, and
// each method's types in types.test.ts.

type IMethods = Record<string, ((...args: unknown[]) => any) | undefined>;

/** A new pipeline in `flow`, its methods looked up by name. */
const pipeline = (flow: IFlow, input: unknown[]) =>
  fromFlow(flow, input) as unknown as IMethods;

const tables = { operators, resolvers } as const;

describe.each(Object.entries(tables))("%s", (kind, table) => {
  describe.each(Object.entries(table))("%s", (name, spec) => {
    const { input = [1, 2, 3], args, expected } = spec.example;

    for (const flow of flows.filter((flow) => !spec[flow])) {
      test(`${flow}: isn't a method`, () => {
        expect(pipeline(flow, input)[name]).toBe(undefined);
      });
    }

    for (const flow of flowsOf(spec)) {
      test(`${flow}: its example's result reaches the caller`, async () => {
        const returned = pipeline(flow, input)[name]!(...args);
        const result = kind === "operators" ? returned.toArray() : returned;
        // A sync pipeline's resolver returns the value itself (#38).
        expect(result instanceof Promise).toBe(flow !== "sync");
        expectResult(flow, await result, expected);
      });
    }
  });
});
