import { describe, expect, test } from "vitest";
import { expectResult, type IFlow } from "./flows.ts";

/** A callback's arguments are the tests' to check, not its types (types.test.ts). */
export type ICallback = (...args: any[]) => any;

/**
 * What the contract tests' callback does with an item: return, throw, or
 * return a Promise that the step awaits where it awaits callbacks.
 */
export type IHook = (item: any) => unknown;

/**
 * `value`, or once `hookResult` settles if it's a Promise: what a callback
 * that calls a hook returns.
 */
export const after = (hookResult: unknown, value: unknown) =>
  hookResult instanceof Promise ? hookResult.then(() => value) : value;

/** Whether a step whose table entry says `awaits` awaits its callback in `flow`. */
export const awaitsIn = (spec: { awaits?: IFlow[] }, flow: IFlow) =>
  (spec.awaits ?? ["async", "parallel"]).includes(flow);

/**
 * Hooks that fail on item 2, by throwing or by rejecting. A step that
 * doesn't await its callback in a flow gets only the one that throws.
 */
export function failuresIn(spec: { awaits?: IFlow[] }, flow: IFlow) {
  const throws = (n: number) => {
    if (n === 2) throw new Error("callback");
  };
  const rejects = async (n: number) => throws(n);
  return awaitsIn(spec, flow)
    ? ([
        ["throws", throws],
        ["rejects", rejects],
      ] as const)
    : ([["throws", throws]] as const);
}

/** One case of an operator's or resolver's own behaviour. */
export type ICase<TArgs extends unknown[]> = {
  /** The input's items. */
  input: unknown[];
  /** The arguments the method is called with. */
  args: TArgs;
  /** The flows it runs in: by default, every flow the method has. */
  flows?: IFlow[];
} & (
  | {
      /** What it yields (an operator) or returns (a resolver). */
      expected: unknown;
    }
  | {
      /** What it throws (sync) or rejects with: an error class or a message. */
      throws: string | RegExp | (new (...args: any[]) => Error);
    }
);

/**
 * Runs each case in each of `methodFlows` that it lists, as
 * `<name> › <flow> › <case>`. `run` gives the result, a Promise in every flow.
 */
export function describeCases<TArgs extends unknown[]>(
  name: string,
  methodFlows: readonly IFlow[],
  cases: Record<string, ICase<TArgs>>,
  run: (flow: IFlow, input: unknown[], args: TArgs) => Promise<unknown>,
) {
  describe(name, () => {
    describe.each(methodFlows)("%s", (flow) => {
      for (const [title, item] of Object.entries(cases)) {
        if (item.flows && !item.flows.includes(flow)) continue;
        test(title, async () => {
          const result = run(flow, item.input, item.args);
          if ("throws" in item) {
            await expect(result).rejects.toThrow(item.throws);
          } else {
            expectResult(flow, await result, item.expected);
          }
        });
      }
    });
  });
}
