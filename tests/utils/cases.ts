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
 * What a failing input or callback throws, each with a name for the test's
 * title: `Error(message)`, and `undefined`. Any value can be thrown, and a
 * falsy one is as much an error as any other (#397).
 */
export const errorsOf = (message: string) =>
  [
    ["an Error", new Error(message)],
    ["undefined", undefined],
  ] as const;

/**
 * Hooks that fail on item 2, by throwing or by rejecting, with each error of
 * `errorsOf("callback")`, and the error each fails with. A step that doesn't
 * await its callback in a flow gets only the ones that throw.
 */
export function failuresIn(
  spec: { awaits?: IFlow[] },
  flow: IFlow,
): Array<[title: string, hook: IHook, error: unknown]> {
  return errorsOf("callback").flatMap(([name, error]) => {
    const throws = (n: number) => {
      if (n === 2) throw error;
    };
    const rejects = async (n: number) => throws(n);
    return awaitsIn(spec, flow)
      ? [
          [`throws ${name}`, throws, error],
          [`rejects with ${name}`, rejects, error],
        ]
      : [[`throws ${name}`, throws, error]];
  });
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
